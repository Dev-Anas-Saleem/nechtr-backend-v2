import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, sql, type SQL } from 'drizzle-orm';

import { AppError } from '../../common/errors/app-error.js';
import { newId } from '../../common/ids.js';
import { RequestContext } from '../../common/request-context.js';
import { APP_ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.js';
import { DatabaseService, type Tx } from '../../database/database.service.js';
import { renders, type RenderFixtureSnapshot } from '../../database/schema/index.js';
import { AiPermissionsService } from '../ai-permissions/ai-permissions.service.js';
import { AuditService } from '../audit/audit.service.js';
import { EntitlementsService } from '../billing/entitlements.service.js';
import { PlacementsService, type PlacementWithFixture } from '../design/placements.service.js';
import { toJobDto } from '../jobs/jobs.controller.js';
import { JobsService, type JobRow } from '../jobs/jobs.service.js';
import { MediaService } from '../media/media.service.js';
import { ProjectsService } from '../projects/projects.service.js';
import { ScenesService } from '../projects/scenes.service.js';
import { buildRenderPrompt } from './render-prompt.js';
import type { RenderDto, RenderQueryDto, RenderRequestedDto, RenderStatus } from './renders.dto.js';

export type RenderRow = typeof renders.$inferSelect;

/**
 * Night renders, API side. A request freezes the scene's design and prompt and enqueues a
 * `render.generate` job in the same transaction; the worker's RenderHandler does the rest.
 */
@Injectable()
export class RendersService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly context: RequestContext,
    private readonly jobs: JobsService,
    private readonly projects: ProjectsService,
    private readonly scenes: ScenesService,
    private readonly placements: PlacementsService,
    private readonly media: MediaService,
    private readonly entitlements: EntitlementsService,
    private readonly aiPermissions: AiPermissionsService,
    @Inject(APP_ENV) private readonly env: Env,
  ) {}

  async request(
    projectId: string,
    sceneId: string,
    idempotencyKey?: string,
  ): Promise<RenderRequestedDto> {
    const { companyId } = this.context.requireTenant();
    const actor = this.context.requireActor();

    const { render, job } = await this.db.tenant(async (tx) => {
      const scene = await this.scenes.requireInTx(tx, projectId, sceneId);

      if (!scene.photoMediaId) {
        throw AppError.conflict('scene_has_no_photo', 'Choose a photo for this scene first');
      }

      const design = (await this.placements.listInTx(tx, sceneId)).map(toSnapshot);

      if (design.length === 0) {
        throw AppError.conflict('scene_has_no_fixtures', 'Place at least one fixture first');
      }

      const renderId = newId();
      const job = await this.jobs.enqueue(tx, {
        type: 'render.generate',
        payload: { renderId, projectId, sceneId },
        idempotencyKey,
      });

      if (job.payload.renderId !== renderId) {
        // A retried request: return the render the first one made.
        const [existing] = await tx.select().from(renders).where(eq(renders.jobId, job.id));

        return { render: existing!, job };
      }

      await this.aiPermissions.requireInTx(tx, 'night_render');
      // Counts against the plan's monthly renders (402 when used up or the plan has ended).
      await this.entitlements.consumeInTx(tx, 'render');

      const [created] = await tx
        .insert(renders)
        .values({
          id: renderId,
          companyId,
          projectId,
          sceneId,
          sourceMediaId: scene.photoMediaId,
          jobId: job.id,
          design,
          prompt: buildRenderPrompt(design),
          provider: this.env.RENDER_PROVIDER,
          model: this.env.RENDER_PROVIDER === 'fake' ? 'none' : this.env.REPLICATE_RENDER_MODEL,
          createdBy: actor.userId,
          updatedBy: actor.userId,
        })
        .returning();

      await this.audit.record(tx, {
        action: 'render.requested',
        targetType: 'render',
        targetId: renderId,
        projectId,
        metadata: { sceneId, fixtureCount: design.length, jobId: job.id },
      });

      return { render: created!, job };
    });

    return { render: await this.toDto(render, job), job: toJobDto(job) };
  }

  /** Renders of a project, newest first. */
  async list(projectId: string, query: RenderQueryDto): Promise<RenderDto[]> {
    return this.db.tenant(async (tx) => {
      await this.projects.requireInTx(tx, projectId);

      const filters: SQL[] = [eq(renders.projectId, projectId)];

      if (query.sceneId) {
        filters.push(eq(renders.sceneId, query.sceneId));
      }

      const rows = await tx
        .select()
        .from(renders)
        .where(and(...filters))
        .orderBy(desc(renders.createdAt), desc(renders.id))
        .limit(100);

      return this.toDtos(tx, rows);
    });
  }

  async get(projectId: string, renderId: string): Promise<RenderDto> {
    return this.db.tenant(async (tx) => {
      await this.projects.requireInTx(tx, projectId);

      const [row] = await tx
        .select()
        .from(renders)
        .where(and(eq(renders.id, renderId), eq(renders.projectId, projectId)));

      if (!row) {
        throw AppError.notFound('render');
      }

      const [dto] = await this.toDtos(tx, [row]);

      return dto!;
    });
  }

  /**
   * For content reports: a finished render of a live project. 409 `render_not_ready` while there
   * is no image, `render_removed` once it was taken down.
   */
  async requireFinishedInTx(tx: Tx, projectId: string, renderId: string): Promise<RenderRow> {
    await this.projects.requireInTx(tx, projectId);

    const [row] = await tx
      .select()
      .from(renders)
      .where(and(eq(renders.id, renderId), eq(renders.projectId, projectId)));

    if (!row) {
      throw AppError.notFound('render');
    }

    if (row.removedAt) {
      throw AppError.conflict('render_removed', 'This render was already taken down');
    }

    if (!row.outputMediaId) {
      throw AppError.conflict('render_not_ready', 'This render has no image yet');
    }

    return row;
  }

  /** For staff acting on a report: takes the image down (audited). Doing it twice is harmless. */
  async takeDownInTx(tx: Tx, renderId: string): Promise<void> {
    const [row] = await tx.select().from(renders).where(eq(renders.id, renderId)).for('update');

    if (!row || row.removedAt) {
      return;
    }

    await tx
      .update(renders)
      .set({
        outputMediaId: null,
        removedAt: new Date(),
        updatedAt: new Date(),
        updatedBy: this.context.actor?.userId ?? null,
        version: sql`${renders.version} + 1`,
      })
      .where(eq(renders.id, renderId));
    await this.audit.record(tx, {
      action: 'render.removed',
      targetType: 'render',
      targetId: renderId,
      projectId: row.projectId,
      metadata: { reason: 'content report' },
    });

    if (row.outputMediaId) {
      await this.media.takeDownInTx(tx, row.outputMediaId);
    }
  }

  private async toDtos(tx: Tx, rows: RenderRow[]): Promise<RenderDto[]> {
    const jobs = await this.jobs.findMany(
      tx,
      rows.map((row) => row.jobId),
    );
    const outputs = await Promise.all(
      rows.map((row) =>
        row.outputMediaId
          ? this.media.requireInTx(tx, row.projectId, row.outputMediaId)
          : Promise.resolve(null),
      ),
    );

    return Promise.all(
      rows.map((row, index) => this.toDto(row, jobs.get(row.jobId), outputs[index] ?? null)),
    );
  }

  private async toDto(
    row: RenderRow,
    job: JobRow | undefined,
    output: Awaited<ReturnType<MediaService['requireInTx']>> | null = null,
  ): Promise<RenderDto> {
    return {
      id: row.id,
      projectId: row.projectId,
      sceneId: row.sceneId,
      status: row.removedAt ? 'removed' : statusOf(job),
      error:
        job?.status === 'failed' && job.error
          ? { code: job.error.code, message: job.error.message }
          : null,
      jobId: row.jobId,
      sourceMediaId: row.sourceMediaId,
      output: output ? await this.media.toDto(output) : null,
      fixtureCount: row.design.length,
      createdAt: row.createdAt,
      completedAt: row.completedAt,
    };
  }
}

function statusOf(job: JobRow | undefined): RenderStatus {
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
      return 'rendering';
  }
}

function toSnapshot(placement: PlacementWithFixture): RenderFixtureSnapshot {
  const { fixture } = placement;

  return {
    placementId: placement.id,
    fixtureId: fixture.id,
    brandName: fixture.brandName,
    model: fixture.model,
    name: fixture.name,
    fixtureType: fixture.fixtureType,
    beamType: fixture.beamType,
    beamAngleDeg: fixture.beamAngleDeg,
    colorTempK: fixture.colorTempK,
    lumens: fixture.lumens,
    renderHints: fixture.renderHints,
    x: placement.x,
    y: placement.y,
    aimDeg: placement.aimDeg,
    intensity: placement.intensity,
    label: placement.label,
  };
}
