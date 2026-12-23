import { setTimeout as sleep } from 'node:timers/promises';

import { Inject, Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';

import { AppError } from '../../common/errors/app-error.js';
import { newId } from '../../common/ids.js';
import { APP_ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.js';
import type { Tx } from '../../database/database.service.js';
import { designVideos, renders, videoPresenters } from '../../database/schema/index.js';
import { AiPermissionsService } from '../ai-permissions/ai-permissions.service.js';
import { AuditService } from '../audit/audit.service.js';
import {
  JobHandlerFor,
  PermanentJobError,
  type JobContext,
  type JobHandler,
} from '../jobs/job-handler.js';
import { MediaService, type MediaRow } from '../media/media.service.js';
import {
  firstOutputUrl,
  ReplicateClient,
  type DownloadedFile,
} from '../rendering/replicate.client.js';
import { fakeVideo } from './fake-video.js';
import { HeyGenClient, type HeyGenVideo } from './heygen.client.js';
import { buildMotionInput, supportsEndFrame, type MotionDuration } from './motion-video.js';
import type { VideoRow } from './videos.service.js';

export interface VideoPayload {
  videoId: string;
  projectId: string;
  renderId: string;
  kind: string;
}

interface Made {
  file: DownloadedFile;
  durationSeconds?: number | null;
  metadata: Record<string, unknown>;
}

const REPLICATE_TERMINAL = new Set(['succeeded', 'failed', 'canceled']);

/**
 * Makes a design video and stores it in S3 as a `video` media asset. Safe to retry, like renders:
 * the provider's job id is saved as soon as it is accepted, so a later attempt picks the same job
 * up instead of paying for a new one (HeyGen also gets our video id as its Idempotency-Key), and a
 * video that already has its file is not made again. The job runner's heartbeat keeps a long wait
 * from looking stalled.
 */
@Injectable()
@JobHandlerFor('video.generate')
export class VideoHandler implements JobHandler<VideoPayload> {
  constructor(
    private readonly replicate: ReplicateClient,
    private readonly heygen: HeyGenClient,
    private readonly media: MediaService,
    private readonly audit: AuditService,
    private readonly aiPermissions: AiPermissionsService,
    @Inject(APP_ENV) private readonly env: Env,
  ) {}

  async handle(ctx: JobContext<VideoPayload>): Promise<Record<string, unknown>> {
    const [video] = await ctx.tenant((tx) =>
      tx.select().from(designVideos).where(eq(designVideos.id, ctx.job.payload.videoId)),
    );

    if (!video) {
      throw new PermanentJobError('video_not_found', 'The video was deleted');
    }

    if (video.removedAt) {
      throw new PermanentJobError('video_removed', 'The render it is made from was taken down');
    }

    if (video.outputMediaId) {
      return { videoId: video.id, mediaId: video.outputMediaId };
    }

    const made =
      video.provider === 'fake'
        ? this.fake()
        : video.kind === 'motion'
          ? await this.motion(ctx, video)
          : await this.presenter(ctx, video);

    if (made.file.body.byteLength > this.env.VIDEO_MAX_BYTES) {
      throw new PermanentJobError(
        'video_too_large',
        `The video is larger than ${this.env.VIDEO_MAX_BYTES} bytes`,
      );
    }

    const contentType = made.file.contentType.startsWith('video/')
      ? made.file.contentType
      : 'video/mp4';
    const mediaId = newId();
    const storageKey = await this.media.uploadGenerated(
      video.projectId,
      mediaId,
      made.file.body,
      contentType,
    );

    await ctx.tenant(async (tx) => {
      await this.media.insertGeneratedInTx(tx, {
        id: mediaId,
        projectId: video.projectId,
        kind: 'video',
        storageKey,
        contentType,
        byteSize: made.file.body.byteLength,
      });
      await tx
        .update(designVideos)
        .set({
          outputMediaId: mediaId,
          ...(made.durationSeconds && { durationSeconds: Math.round(made.durationSeconds) }),
          completedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(designVideos.id, video.id));
      await this.audit.record(tx, {
        action: 'video.completed',
        targetType: 'design_video',
        targetId: video.id,
        projectId: video.projectId,
        metadata: {
          renderId: video.renderId,
          kind: video.kind,
          mediaId,
          provider: video.provider,
          ...made.metadata,
        },
      });
    });

    return { videoId: video.id, mediaId };
  }

  /** Development only (VIDEO_PROVIDER or AVATAR_PROVIDER=fake): a tiny placeholder clip. */
  private fake(): Made {
    if (this.env.NODE_ENV === 'production') {
      throw new PermanentJobError('provider_not_configured', 'Fake videos are off in production');
    }

    return { file: fakeVideo(), metadata: { fake: true } };
  }

  /** Image-to-video on Replicate, resuming a prediction made by an earlier attempt. */
  private async motion(ctx: JobContext<VideoPayload>, video: VideoRow): Promise<Made> {
    const { signal, logger } = ctx;

    if (!this.replicate.configured) {
      throw new PermanentJobError('provider_not_configured', 'REPLICATE_API_TOKEN is not set');
    }

    let predictionId = video.providerJobId;

    if (!predictionId) {
      const { photo, night } = await this.renderFiles(ctx, video);

      await ctx.tenant((tx) =>
        this.aiPermissions.requireForJobInTx(tx, video.createdBy, 'motion_video'),
      );

      const endFrame = video.style === 'lights_on' && supportsEndFrame(video.model);
      const input = buildMotionInput(video.model, {
        prompt: video.prompt ?? '',
        startImageUrl: await this.media.downloadUrl(endFrame ? photo : night),
        endImageUrl: endFrame ? await this.media.downloadUrl(night) : null,
        durationSeconds: (video.durationSeconds ?? 5) as MotionDuration,
      });
      const prediction = await this.replicate.createPrediction(video.model, input, signal);

      predictionId = prediction.id;
      await this.saveProviderJobId(ctx, video.id, predictionId);
      logger.log({ videoId: video.id, predictionId }, 'Video prediction created');
    }

    for (;;) {
      const prediction = await this.replicate.getPrediction(predictionId, signal);

      if (REPLICATE_TERMINAL.has(prediction.status)) {
        if (prediction.status !== 'succeeded') {
          throw new PermanentJobError(
            'video_failed',
            prediction.error ?? `The video was ${prediction.status} by the provider`,
          );
        }

        const url = firstOutputUrl(prediction.output);

        if (!url) {
          throw new PermanentJobError('video_failed', 'The provider returned no video');
        }

        return {
          file: await this.replicate.download(url, signal),
          metadata: { predictionId, predictSeconds: prediction.metrics?.predict_time ?? null },
        };
      }

      await sleep(this.env.VIDEO_POLL_INTERVAL_MS, undefined, { signal });
    }
  }

  /** The contractor's avatar on HeyGen, in front of the night render. */
  private async presenter(ctx: JobContext<VideoPayload>, video: VideoRow): Promise<Made> {
    const { signal, logger } = ctx;

    if (!this.heygen.configured) {
      throw new PermanentJobError('provider_not_configured', 'HEYGEN_API_KEY is not set');
    }

    let heygenId = video.providerJobId;

    if (!heygenId) {
      const { night } = await this.renderFiles(ctx, video);
      const [presenter] = await ctx.tenant((tx) =>
        tx.select().from(videoPresenters).where(eq(videoPresenters.id, video.presenterId!)),
      );

      if (!presenter) {
        throw new PermanentJobError('presenter_not_found', 'The avatar was removed');
      }

      await ctx.tenant(async (tx) => {
        await this.aiPermissions.requireForJobInTx(tx, video.createdBy, 'presenter_video');

        if (presenter.userId) {
          await this.aiPermissions.requireForJobInTx(tx, presenter.userId, 'presenter_video');
        }
      });

      const created = await this.heygen.createAvatarVideo(
        {
          avatarId: presenter.avatarId,
          voiceId: presenter.voiceId,
          script: video.script ?? '',
          backgroundImageUrl: await this.media.downloadUrl(night),
          title: `Nechtr design video ${video.id}`,
        },
        video.id,
        signal,
      );

      heygenId = created.videoId;
      await this.saveProviderJobId(ctx, video.id, heygenId);
      logger.log({ videoId: video.id, heygenId }, 'Avatar video created');
    }

    let result: HeyGenVideo;

    for (;;) {
      result = await this.heygen.getVideo(heygenId, signal);

      if (result.status === 'completed' || result.status === 'failed') {
        break;
      }

      await sleep(this.env.VIDEO_POLL_INTERVAL_MS, undefined, { signal });
    }

    if (result.status === 'failed' || !result.videoUrl) {
      throw new PermanentJobError(
        'video_failed',
        result.failureMessage ?? result.failureCode ?? 'The provider returned no video',
      );
    }

    return {
      file: await this.heygen.download(result.videoUrl, signal),
      durationSeconds: result.durationSeconds,
      metadata: { heygenId, durationSeconds: result.durationSeconds },
    };
  }

  private async saveProviderJobId(
    ctx: JobContext<VideoPayload>,
    id: string,
    providerJobId: string,
  ) {
    await ctx.tenant((tx) =>
      tx
        .update(designVideos)
        .set({ providerJobId, updatedAt: new Date() })
        .where(eq(designVideos.id, id)),
    );
  }

  /** The render's daytime photo and night image. */
  private async renderFiles(
    ctx: JobContext<VideoPayload>,
    video: VideoRow,
  ): Promise<{ photo: MediaRow; night: MediaRow }> {
    return ctx
      .tenant(async (tx: Tx) => {
        const [render] = await tx.select().from(renders).where(eq(renders.id, video.renderId));

        if (!render?.outputMediaId) {
          throw AppError.notFound('render');
        }

        return {
          photo: await this.media.requireInTx(tx, video.projectId, render.sourceMediaId),
          night: await this.media.requireInTx(tx, video.projectId, render.outputMediaId),
        };
      })
      .catch((error: unknown) => {
        throw error instanceof AppError
          ? new PermanentJobError(
              'source_unavailable',
              'The render or its photo is no longer available',
            )
          : error;
      });
  }
}
