import { Injectable } from '@nestjs/common';
import { and, asc, eq, isNull, sql } from 'drizzle-orm';

import { AppError } from '../../common/errors/app-error.js';
import { newId } from '../../common/ids.js';
import { RequestContext } from '../../common/request-context.js';
import { DatabaseService, type Tx } from '../../database/database.service.js';
import { scenes } from '../../database/schema/index.js';
import { AuditService } from '../audit/audit.service.js';
import { ProjectsService } from './projects.service.js';
import type { CreateSceneDto, SceneDto, UpdateSceneDto } from './scenes.dto.js';

export type SceneRow = typeof scenes.$inferSelect;

@Injectable()
export class ScenesService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly context: RequestContext,
    private readonly projects: ProjectsService,
  ) {}

  async create(projectId: string, input: CreateSceneDto): Promise<SceneDto> {
    const { companyId } = this.context.requireTenant();
    const actor = this.context.requireActor();
    const id = input.id ?? newId();

    const row = await this.db.tenant(async (tx) => {
      // Locking the project serialises scene creation, so default positions never collide.
      await this.projects.requireInTx(tx, projectId, true);

      const position = input.position ?? (await this.nextPosition(tx, projectId));
      const [created] = await tx
        .insert(scenes)
        .values({
          id,
          companyId,
          projectId,
          name: input.name,
          position,
          notes: input.notes ?? null,
          createdBy: actor.userId,
          updatedBy: actor.userId,
        })
        .onConflictDoNothing({ target: scenes.id })
        .returning();

      if (!created) {
        const existing = await this.findRow(tx, projectId, id);

        if (!existing) {
          throw AppError.conflict('id_conflict', 'This id is already used. Generate a new one.');
        }

        return existing;
      }

      await this.audit.record(tx, {
        action: 'scene.created',
        targetType: 'scene',
        targetId: id,
        projectId,
        after: pickAudited(created),
      });

      return created;
    });

    return toSceneDto(row);
  }

  async list(projectId: string): Promise<SceneDto[]> {
    const rows = await this.db.tenant(async (tx) => {
      await this.projects.requireInTx(tx, projectId);

      return tx
        .select()
        .from(scenes)
        .where(and(eq(scenes.projectId, projectId), isNull(scenes.deletedAt)))
        .orderBy(asc(scenes.position), asc(scenes.id));
    });

    return rows.map(toSceneDto);
  }

  async get(projectId: string, sceneId: string): Promise<SceneDto> {
    return toSceneDto(await this.db.tenant((tx) => this.requireInTx(tx, projectId, sceneId)));
  }

  async update(projectId: string, sceneId: string, input: UpdateSceneDto): Promise<SceneDto> {
    const actor = this.context.requireActor();

    const row = await this.db.tenant(async (tx) => {
      const before = await this.requireInTx(tx, projectId, sceneId, true);

      if (before.version !== input.version) {
        throw AppError.versionConflict('scene', toSceneDto(before));
      }

      const [after] = await tx
        .update(scenes)
        .set({
          ...(typeof input.name === 'string' && { name: input.name }),
          ...(typeof input.position === 'number' && { position: input.position }),
          ...(input.notes !== undefined && { notes: input.notes }),
          updatedAt: new Date(),
          updatedBy: actor.userId,
          version: sql`${scenes.version} + 1`,
        })
        .where(eq(scenes.id, sceneId))
        .returning();

      await this.audit.record(tx, {
        action: 'scene.updated',
        targetType: 'scene',
        targetId: sceneId,
        projectId,
        before: pickAudited(before),
        after: pickAudited(after!),
      });

      return after!;
    });

    return toSceneDto(row);
  }

  async remove(projectId: string, sceneId: string): Promise<void> {
    const actor = this.context.requireActor();

    await this.db.tenant(async (tx) => {
      const before = await this.requireInTx(tx, projectId, sceneId, true);

      await tx
        .update(scenes)
        .set({
          deletedAt: new Date(),
          updatedAt: new Date(),
          updatedBy: actor.userId,
          version: sql`${scenes.version} + 1`,
        })
        .where(eq(scenes.id, sceneId));
      await this.audit.record(tx, {
        action: 'scene.deleted',
        targetType: 'scene',
        targetId: sceneId,
        projectId,
        before: pickAudited(before),
      });
    });
  }

  /**
   * For the media module: sets or clears the scene's site photo. The caller has checked that the
   * photo is a ready site photo of this project.
   */
  async setPhotoInTx(
    tx: Tx,
    projectId: string,
    sceneId: string,
    photoMediaId: string | null,
    version: number,
  ): Promise<SceneRow> {
    const actor = this.context.requireActor();
    const before = await this.requireInTx(tx, projectId, sceneId, true);

    if (before.version !== version) {
      throw AppError.versionConflict('scene', toSceneDto(before));
    }

    const [after] = await tx
      .update(scenes)
      .set({
        photoMediaId,
        updatedAt: new Date(),
        updatedBy: actor.userId,
        version: sql`${scenes.version} + 1`,
      })
      .where(eq(scenes.id, sceneId))
      .returning();

    await this.audit.record(tx, {
      action: 'scene.photo_changed',
      targetType: 'scene',
      targetId: sceneId,
      projectId,
      before: { photoMediaId: before.photoMediaId },
      after: { photoMediaId },
    });

    return after!;
  }

  /**
   * For other modules: a live scene of a live project in the current company, inside their
   * transaction. Throws 404 `project_not_found` or `scene_not_found`.
   */
  async requireInTx(
    tx: Tx,
    projectId: string,
    sceneId: string,
    forUpdate = false,
  ): Promise<SceneRow> {
    await this.projects.requireInTx(tx, projectId);

    const row = await this.findRow(tx, projectId, sceneId, forUpdate);

    if (!row) {
      throw AppError.notFound('scene');
    }

    return row;
  }

  /** For other modules: ids of the project's live scenes, inside their transaction. */
  /** For documents: the project's live scenes in display order, inside the caller's transaction. */
  async listInTx(tx: Tx, projectId: string): Promise<SceneRow[]> {
    return tx
      .select()
      .from(scenes)
      .where(and(eq(scenes.projectId, projectId), isNull(scenes.deletedAt)))
      .orderBy(asc(scenes.position), asc(scenes.id));
  }

  async liveIdsInTx(tx: Tx, projectId: string): Promise<string[]> {
    const rows = await tx
      .select({ id: scenes.id })
      .from(scenes)
      .where(and(eq(scenes.projectId, projectId), isNull(scenes.deletedAt)));

    return rows.map((row) => row.id);
  }

  private async findRow(
    tx: Tx,
    projectId: string,
    sceneId: string,
    forUpdate = false,
  ): Promise<SceneRow | undefined> {
    const query = tx
      .select()
      .from(scenes)
      .where(
        and(eq(scenes.id, sceneId), eq(scenes.projectId, projectId), isNull(scenes.deletedAt)),
      );
    const [row] = forUpdate ? await query.for('update') : await query;

    return row;
  }

  private async nextPosition(tx: Tx, projectId: string): Promise<number> {
    const [row] = await tx
      .select({ next: sql<number>`coalesce(max(${scenes.position}) + 1, 0)::int` })
      .from(scenes)
      .where(and(eq(scenes.projectId, projectId), isNull(scenes.deletedAt)));

    return row?.next ?? 0;
  }
}

function pickAudited(row: SceneRow): Record<string, unknown> {
  return { name: row.name, position: row.position, notes: row.notes };
}

export function toSceneDto(row: SceneRow): SceneDto {
  return {
    id: row.id,
    projectId: row.projectId,
    name: row.name,
    position: row.position,
    notes: row.notes,
    photoMediaId: row.photoMediaId,
    version: row.version,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}
