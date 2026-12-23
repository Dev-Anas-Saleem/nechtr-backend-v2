import { setTimeout as sleep } from 'node:timers/promises';

import { Inject, Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';

import { AppError } from '../../common/errors/app-error.js';
import { newId } from '../../common/ids.js';
import { APP_ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.js';
import { renders } from '../../database/schema/index.js';
import { AiPermissionsService } from '../ai-permissions/ai-permissions.service.js';
import { AuditService } from '../audit/audit.service.js';
import {
  JobHandlerFor,
  PermanentJobError,
  type JobContext,
  type JobHandler,
} from '../jobs/job-handler.js';
import { MediaService } from '../media/media.service.js';
import type { RenderRow } from './renders.service.js';
import {
  buildModelInput,
  firstOutputUrl,
  ReplicateClient,
  type DownloadedFile,
  type Prediction,
} from './replicate.client.js';

export interface RenderPayload {
  renderId: string;
  projectId: string;
  sceneId: string;
}

const TERMINAL = new Set(['succeeded', 'failed', 'canceled']);

/**
 * Runs a night render: sends the scene photo and the frozen prompt to Replicate, waits for the
 * result, and stores it in S3 as a `render` media asset. Safe to retry: the prediction id is saved
 * as soon as Replicate accepts it, so a later attempt picks the same prediction up instead of
 * paying for a new one, and a render that already has its image is not made again.
 */
@Injectable()
@JobHandlerFor('render.generate')
export class RenderHandler implements JobHandler<RenderPayload> {
  constructor(
    private readonly replicate: ReplicateClient,
    private readonly media: MediaService,
    private readonly audit: AuditService,
    private readonly aiPermissions: AiPermissionsService,
    @Inject(APP_ENV) private readonly env: Env,
  ) {}

  async handle(ctx: JobContext<RenderPayload>): Promise<Record<string, unknown>> {
    const { job } = ctx;
    const [render] = await ctx.tenant((tx) =>
      tx.select().from(renders).where(eq(renders.id, job.payload.renderId)),
    );

    if (!render) {
      throw new PermanentJobError('render_not_found', 'The render was deleted');
    }

    if (render.outputMediaId) {
      return { renderId: render.id, mediaId: render.outputMediaId };
    }

    const { file, metadata } =
      render.provider === 'fake'
        ? await this.fakeRender(ctx, render)
        : await this.replicateRender(ctx, render);
    const mediaId = newId();
    const storageKey = await this.media.uploadGenerated(
      render.projectId,
      mediaId,
      file.body,
      file.contentType,
    );

    await ctx.tenant(async (tx) => {
      await this.media.insertGeneratedInTx(tx, {
        id: mediaId,
        projectId: render.projectId,
        kind: 'render',
        storageKey,
        contentType: file.contentType,
        byteSize: file.body.byteLength,
      });
      await tx
        .update(renders)
        .set({ outputMediaId: mediaId, completedAt: new Date(), updatedAt: new Date() })
        .where(eq(renders.id, render.id));
      await this.audit.record(tx, {
        action: 'render.completed',
        targetType: 'render',
        targetId: render.id,
        projectId: render.projectId,
        metadata: {
          sceneId: render.sceneId,
          mediaId,
          provider: render.provider,
          ...metadata,
        },
      });
    });

    return { renderId: render.id, mediaId };
  }

  /** Sends the photo and prompt to Replicate, resuming a prediction made by an earlier attempt. */
  private async replicateRender(
    ctx: JobContext<RenderPayload>,
    render: RenderRow,
  ): Promise<{ file: DownloadedFile; metadata: Record<string, unknown> }> {
    const { signal, logger } = ctx;

    if (!this.replicate.configured) {
      throw new PermanentJobError('provider_not_configured', 'REPLICATE_API_TOKEN is not set');
    }

    let predictionId = render.providerPredictionId;

    if (!predictionId) {
      const source = await this.requireSource(ctx, render);

      await ctx.tenant((tx) =>
        this.aiPermissions.requireForJobInTx(tx, render.createdBy, 'night_render'),
      );

      const prediction = await this.replicate.createPrediction(
        render.model,
        buildModelInput(render.model, render.prompt, await this.media.downloadUrl(source)),
        signal,
      );

      predictionId = prediction.id;
      await ctx.tenant((tx) =>
        tx
          .update(renders)
          .set({ providerPredictionId: predictionId, updatedAt: new Date() })
          .where(eq(renders.id, render.id)),
      );
      logger.log({ renderId: render.id, predictionId }, 'Render prediction created');
    }

    const prediction = await this.waitForPrediction(predictionId, signal);

    if (prediction.status !== 'succeeded') {
      throw new PermanentJobError(
        'render_failed',
        prediction.error ?? `The render was ${prediction.status} by the provider`,
      );
    }

    const url = firstOutputUrl(prediction.output);

    if (!url) {
      throw new PermanentJobError('render_failed', 'The provider returned no image');
    }

    return {
      file: await this.replicate.download(url, signal),
      metadata: { predictionId, predictSeconds: prediction.metrics?.predict_time ?? null },
    };
  }

  /** Development only (RENDER_PROVIDER=fake): the "render" is a copy of the photo. */
  private async fakeRender(
    ctx: JobContext<RenderPayload>,
    render: RenderRow,
  ): Promise<{ file: DownloadedFile; metadata: Record<string, unknown> }> {
    if (this.env.NODE_ENV === 'production') {
      throw new PermanentJobError('provider_not_configured', 'Fake renders are off in production');
    }

    const source = await this.requireSource(ctx, render);

    return { file: await this.media.read(source), metadata: { fake: true } };
  }

  private async requireSource(ctx: JobContext<RenderPayload>, render: RenderRow) {
    return ctx
      .tenant((tx) => this.media.requireInTx(tx, render.projectId, render.sourceMediaId))
      .catch((error: unknown) => {
        throw error instanceof AppError
          ? new PermanentJobError('source_unavailable', 'The scene photo is no longer available')
          : error;
      });
  }

  private async waitForPrediction(id: string, signal: AbortSignal): Promise<Prediction> {
    for (;;) {
      const prediction = await this.replicate.getPrediction(id, signal);

      if (TERMINAL.has(prediction.status)) {
        return prediction;
      }

      await sleep(this.env.REPLICATE_POLL_INTERVAL_MS, undefined, { signal });
    }
  }
}
