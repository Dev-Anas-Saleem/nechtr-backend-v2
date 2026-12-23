import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';

import { AppError } from '../../common/errors/app-error.js';
import { newId } from '../../common/ids.js';
import { RequestContext } from '../../common/request-context.js';
import { APP_ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.js';
import { DatabaseService, type Tx } from '../../database/database.service.js';
import { companies, designVideos, renders, videoPresenters } from '../../database/schema/index.js';
import { AiPermissionsService } from '../ai-permissions/ai-permissions.service.js';
import { AuditService } from '../audit/audit.service.js';
import { EntitlementsService } from '../billing/entitlements.service.js';
import { CustomersService } from '../customers/customers.service.js';
import { toJobDto } from '../jobs/jobs.controller.js';
import { JobsService, type JobRow } from '../jobs/jobs.service.js';
import { MediaService, type MediaRow } from '../media/media.service.js';
import { ProjectsService } from '../projects/projects.service.js';
import type { RenderRow } from '../rendering/renders.service.js';
import { buildMotionPrompt, supportsEndFrame } from './motion-video.js';
import { VideoPresentersService, type PresenterRow } from './video-presenters.service.js';
import { buildPresenterScript } from './video-script.js';
import type {
  CreateVideoDto,
  ScriptPreviewDto,
  ScriptQueryDto,
  VideoDto,
  VideoRequestedDto,
  VideoStatus,
} from './videos.dto.js';

export type VideoRow = typeof designVideos.$inferSelect;

/**
 * Design videos, API side. A request freezes what is sent to the provider (the motion prompt or
 * the avatar's script) and enqueues a `video.generate` job in the same transaction; the worker's
 * VideoHandler does the rest. Both kinds start from a finished night render.
 */
@Injectable()
export class VideosService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly context: RequestContext,
    private readonly jobs: JobsService,
    private readonly projects: ProjectsService,
    private readonly customers: CustomersService,
    private readonly media: MediaService,
    private readonly presenters: VideoPresentersService,
    private readonly entitlements: EntitlementsService,
    private readonly aiPermissions: AiPermissionsService,
    @Inject(APP_ENV) private readonly env: Env,
  ) {}

  async request(
    projectId: string,
    input: CreateVideoDto,
    idempotencyKey?: string,
  ): Promise<VideoRequestedDto> {
    const { companyId } = this.context.requireTenant();
    const actor = this.context.requireActor();

    const { video, job, presenter } = await this.db.tenant(async (tx) => {
      const render = await this.requireFinishedRender(tx, projectId, input.renderId);
      const plan =
        input.kind === 'motion'
          ? this.planMotion(input)
          : await this.planPresenter(tx, projectId, render, input);
      const videoId = newId();
      const job = await this.jobs.enqueue(tx, {
        type: 'video.generate',
        payload: { videoId, projectId, renderId: render.id, kind: input.kind },
        idempotencyKey,
      });

      if (job.payload.videoId !== videoId) {
        // A retried request: return the video the first one made.
        const [existing] = await tx
          .select()
          .from(designVideos)
          .where(eq(designVideos.jobId, job.id));

        return { video: existing!, job, presenter: await this.presenterOf(tx, existing!) };
      }

      await this.requireAiPermission(tx, input.kind, plan.presenter);
      // Counts against the plan's monthly videos (402 when used up or the plan has ended).
      await this.entitlements.consumeInTx(tx, 'video');

      const [created] = await tx
        .insert(designVideos)
        .values({
          id: videoId,
          companyId,
          projectId,
          renderId: render.id,
          kind: input.kind,
          ...plan.values,
          jobId: job.id,
          createdBy: actor.userId,
          updatedBy: actor.userId,
        })
        .returning();

      await this.audit.record(tx, {
        action: 'video.requested',
        targetType: 'design_video',
        targetId: videoId,
        projectId,
        metadata: {
          renderId: render.id,
          kind: input.kind,
          style: created!.style,
          presenterId: created!.presenterId,
          provider: created!.provider,
          jobId: job.id,
        },
      });

      return { video: created!, job, presenter: plan.presenter };
    });

    return { video: await this.toDto(video, job, presenter), job: toJobDto(job) };
  }

  /** The default words for a presenter video, so the app can show them for editing first. */
  async previewScript(projectId: string, query: ScriptQueryDto): Promise<ScriptPreviewDto> {
    return this.db.tenant(async (tx) => {
      const render = await this.requireFinishedRender(tx, projectId, query.renderId);
      const presenter = await this.presenters.resolveInTx(tx, query.presenterId);

      return {
        presenter: { id: presenter.id, name: presenter.name },
        script: await this.defaultScript(tx, projectId, render, presenter),
      };
    });
  }

  /** Videos of a project, newest first. */
  async list(projectId: string, renderId?: string): Promise<VideoDto[]> {
    return this.db.tenant(async (tx) => {
      await this.projects.requireInTx(tx, projectId);

      const rows = await tx
        .select()
        .from(designVideos)
        .where(
          and(
            eq(designVideos.projectId, projectId),
            ...(renderId ? [eq(designVideos.renderId, renderId)] : []),
          ),
        )
        .orderBy(desc(designVideos.createdAt), desc(designVideos.id))
        .limit(100);

      return this.toDtos(tx, rows);
    });
  }

  async get(projectId: string, videoId: string): Promise<VideoDto> {
    return this.db.tenant(async (tx) => {
      await this.projects.requireInTx(tx, projectId);

      const [row] = await tx
        .select()
        .from(designVideos)
        .where(and(eq(designVideos.id, videoId), eq(designVideos.projectId, projectId)));

      if (!row) {
        throw AppError.notFound('video');
      }

      const [dto] = await this.toDtos(tx, [row]);

      return dto!;
    });
  }

  /** The caller must allow it, and so must the team member whose avatar speaks. */
  private async requireAiPermission(
    tx: Tx,
    kind: CreateVideoDto['kind'],
    presenter: PresenterRow | null,
  ): Promise<void> {
    if (kind === 'motion') {
      await this.aiPermissions.requireInTx(tx, 'motion_video');

      return;
    }

    await this.aiPermissions.requireInTx(tx, 'presenter_video');

    if (
      presenter?.userId &&
      !(await this.aiPermissions.isAllowedInTx(tx, presenter.userId, 'presenter_video'))
    ) {
      throw AppError.conflict(
        'presenter_permission_required',
        `${presenter.name} has not allowed AI avatar videos. They can do that in their own settings.`,
        { presenterId: presenter.id },
      );
    }
  }

  private planMotion(input: CreateVideoDto) {
    if (input.presenterId !== undefined || input.script !== undefined) {
      throw AppError.badRequest(
        'invalid_video_options',
        'presenterId and script are for presenter videos',
      );
    }

    const style = input.style ?? 'lights_on';
    const provider = this.env.VIDEO_PROVIDER;
    const model = provider === 'fake' ? 'none' : this.env.REPLICATE_VIDEO_MODEL;

    if (style === 'lights_on' && provider !== 'fake' && !supportsEndFrame(model)) {
      throw AppError.conflict(
        'style_not_supported',
        `The video model ${model} cannot end on the night render. Use night_drift.`,
      );
    }

    return {
      presenter: null,
      values: {
        style,
        prompt: buildMotionPrompt(style),
        durationSeconds: input.durationSeconds ?? 5,
        provider,
        model,
      },
    };
  }

  private async planPresenter(tx: Tx, projectId: string, render: RenderRow, input: CreateVideoDto) {
    if (input.style !== undefined || input.durationSeconds !== undefined) {
      throw AppError.badRequest(
        'invalid_video_options',
        'style and durationSeconds are for motion videos',
      );
    }

    const presenter = await this.presenters.resolveInTx(tx, input.presenterId);
    const script =
      input.script?.trim() || (await this.defaultScript(tx, projectId, render, presenter));
    const provider = this.env.AVATAR_PROVIDER;

    return {
      presenter,
      values: {
        presenterId: presenter.id,
        script,
        provider,
        model: provider === 'fake' ? 'none' : 'heygen-v3',
      },
    };
  }

  private async defaultScript(
    tx: Tx,
    projectId: string,
    render: RenderRow,
    presenter: PresenterRow,
  ): Promise<string> {
    const { companyId } = this.context.requireTenant();
    const project = await this.projects.requireInTx(tx, projectId);
    const [company] = await tx
      .select({ name: companies.name })
      .from(companies)
      .where(eq(companies.id, companyId));
    const client = project.propertyId
      ? (await this.customers.clientSummaries(tx, [project.propertyId])).get(project.propertyId)
      : undefined;

    return buildPresenterScript({
      clientName: client?.name ?? null,
      companyName: company?.name ?? 'our team',
      presenterName: presenter.name,
      design: render.design,
    });
  }

  /** A render of this project with its image. 409 `render_not_ready` while it is still going. */
  private async requireFinishedRender(
    tx: Tx,
    projectId: string,
    renderId: string,
  ): Promise<RenderRow> {
    await this.projects.requireInTx(tx, projectId);

    const [render] = await tx
      .select()
      .from(renders)
      .where(and(eq(renders.id, renderId), eq(renders.projectId, projectId)));

    if (!render) {
      throw AppError.notFound('render');
    }

    if (render.removedAt) {
      throw AppError.conflict('render_removed', 'This render was taken down. Make a new one.');
    }

    if (!render.outputMediaId) {
      throw AppError.conflict('render_not_ready', 'Wait for the night render to finish first');
    }

    return render;
  }

  /**
   * For content reports: a finished video of a live project. 409 `video_not_ready` while there
   * is no file, `video_removed` once it was taken down.
   */
  async requireFinishedInTx(tx: Tx, projectId: string, videoId: string): Promise<VideoRow> {
    await this.projects.requireInTx(tx, projectId);

    const [row] = await tx
      .select()
      .from(designVideos)
      .where(and(eq(designVideos.id, videoId), eq(designVideos.projectId, projectId)));

    if (!row) {
      throw AppError.notFound('video');
    }

    if (row.removedAt) {
      throw AppError.conflict('video_removed', 'This video was already taken down');
    }

    if (!row.outputMediaId) {
      throw AppError.conflict('video_not_ready', 'This video is not finished yet');
    }

    return row;
  }

  /**
   * For staff acting on a report: takes a video down, or every video made from a render that was
   * taken down (audited). Doing it twice is harmless.
   */
  async takeDownInTx(tx: Tx, which: { videoId: string } | { renderId: string }): Promise<void> {
    const rows = await tx
      .select()
      .from(designVideos)
      .where(
        and(
          'videoId' in which
            ? eq(designVideos.id, which.videoId)
            : eq(designVideos.renderId, which.renderId),
          isNull(designVideos.removedAt),
        ),
      )
      .orderBy(designVideos.id)
      .for('update');

    for (const row of rows) {
      await tx
        .update(designVideos)
        .set({
          outputMediaId: null,
          removedAt: new Date(),
          updatedAt: new Date(),
          updatedBy: this.context.actor?.userId ?? null,
          version: sql`${designVideos.version} + 1`,
        })
        .where(eq(designVideos.id, row.id));
      await this.audit.record(tx, {
        action: 'video.removed',
        targetType: 'design_video',
        targetId: row.id,
        projectId: row.projectId,
        metadata: { reason: 'content report', renderId: row.renderId },
      });

      if (row.outputMediaId) {
        await this.media.takeDownInTx(tx, row.outputMediaId);
      }
    }
  }

  private async presenterOf(tx: Tx, row: VideoRow): Promise<PresenterRow | null> {
    if (!row.presenterId) {
      return null;
    }

    const [presenter] = await tx
      .select()
      .from(videoPresenters)
      .where(eq(videoPresenters.id, row.presenterId));

    return presenter ?? null;
  }

  private async toDtos(tx: Tx, rows: VideoRow[]): Promise<VideoDto[]> {
    const jobs = await this.jobs.findMany(
      tx,
      rows.map((row) => row.jobId),
    );
    const presenterIds = [...new Set(rows.flatMap((row) => row.presenterId ?? []))];
    const presenters = presenterIds.length
      ? await tx.select().from(videoPresenters).where(inArray(videoPresenters.id, presenterIds))
      : [];
    const byId = new Map(presenters.map((row) => [row.id, row]));
    const outputs = await Promise.all(
      rows.map((row) =>
        row.outputMediaId
          ? this.media.requireInTx(tx, row.projectId, row.outputMediaId)
          : Promise.resolve(null),
      ),
    );

    return Promise.all(
      rows.map((row, index) =>
        this.toDto(
          row,
          jobs.get(row.jobId),
          row.presenterId ? (byId.get(row.presenterId) ?? null) : null,
          outputs[index] ?? null,
        ),
      ),
    );
  }

  private async toDto(
    row: VideoRow,
    job: JobRow | undefined,
    presenter: PresenterRow | null,
    output: MediaRow | null = null,
  ): Promise<VideoDto> {
    return {
      id: row.id,
      projectId: row.projectId,
      renderId: row.renderId,
      kind: row.kind,
      style: row.style,
      presenter: presenter ? { id: presenter.id, name: presenter.name } : null,
      script: row.script,
      durationSeconds: row.durationSeconds,
      status: row.removedAt ? 'removed' : statusOf(job),
      error:
        job?.status === 'failed' && job.error
          ? { code: job.error.code, message: job.error.message }
          : null,
      jobId: row.jobId,
      output: output ? await this.media.toDto(output) : null,
      createdAt: row.createdAt,
      completedAt: row.completedAt,
    };
  }
}

function statusOf(job: JobRow | undefined): VideoStatus {
  switch (job?.status) {
    case 'queued':
      return 'queued';
    case 'succeeded':
      return 'succeeded';
    case 'failed':
    case 'cancelled':
    case undefined:
      return 'failed';
    default:
      return 'generating';
  }
}
