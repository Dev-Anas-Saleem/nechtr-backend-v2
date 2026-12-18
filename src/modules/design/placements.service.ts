import { Injectable } from '@nestjs/common';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';

import { AppError } from '../../common/errors/app-error.js';
import { newId } from '../../common/ids.js';
import { RequestContext } from '../../common/request-context.js';
import { DatabaseService, type Tx } from '../../database/database.service.js';
import { fixturePlacements } from '../../database/schema/index.js';
import { AuditService } from '../audit/audit.service.js';
import { CatalogService, type FixtureWithBrand } from '../catalog/catalog.service.js';
import { ScenesService } from '../projects/scenes.service.js';
import type { CreatePlacementDto, PlacementDto, UpdatePlacementDto } from './placements.dto.js';

export type PlacementRow = typeof fixturePlacements.$inferSelect;
export type PlacementWithFixture = PlacementRow & { fixture: FixtureWithBrand };

const AUDITED = ['fixtureId', 'x', 'y', 'aimDeg', 'intensity', 'label'] as const;

/**
 * Fixtures placed on a scene's photo (the design). Every change is audited against the project,
 * which answers "who added this fixture" (feature 7).
 */
@Injectable()
export class PlacementsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly context: RequestContext,
    private readonly scenes: ScenesService,
    private readonly catalog: CatalogService,
  ) {}

  async list(projectId: string, sceneId: string): Promise<PlacementDto[]> {
    const rows = await this.db.tenant(async (tx) => {
      await this.scenes.requireInTx(tx, projectId, sceneId);

      return this.listInTx(tx, sceneId);
    });

    return rows.map(toPlacementDto);
  }

  async create(
    projectId: string,
    sceneId: string,
    input: CreatePlacementDto,
  ): Promise<PlacementDto> {
    const { companyId } = this.context.requireTenant();
    const actor = this.context.requireActor();
    const id = input.id ?? newId();

    const row = await this.db.tenant(async (tx) => {
      const scene = await this.scenes.requireInTx(tx, projectId, sceneId);

      if (!scene.photoMediaId) {
        throw AppError.conflict(
          'scene_has_no_photo',
          'Choose a photo for this scene before placing fixtures on it',
        );
      }

      const fixtures = await this.catalog.requireActiveFixtures(tx, [input.fixtureId]);
      const [created] = await tx
        .insert(fixturePlacements)
        .values({
          id,
          companyId,
          projectId,
          sceneId,
          fixtureId: input.fixtureId,
          x: input.x,
          y: input.y,
          aimDeg: input.aimDeg ?? null,
          intensity: input.intensity ?? null,
          label: input.label ?? null,
          createdBy: actor.userId,
          updatedBy: actor.userId,
        })
        .onConflictDoNothing({ target: fixturePlacements.id })
        .returning();

      if (!created) {
        return this.requireReplay(tx, sceneId, id);
      }

      const fixture = fixtures.get(input.fixtureId)!;

      await this.audit.record(tx, {
        action: 'fixture.placed',
        targetType: 'fixture_placement',
        targetId: id,
        projectId,
        after: pickAudited(created),
        metadata: { sceneId, fixture: `${fixture.brandName} ${fixture.model}` },
      });

      return { ...created, fixture };
    });

    return toPlacementDto(row);
  }

  async update(
    projectId: string,
    sceneId: string,
    placementId: string,
    input: UpdatePlacementDto,
  ): Promise<PlacementDto> {
    const actor = this.context.requireActor();

    const row = await this.db.tenant(async (tx) => {
      const before = await this.requireRow(tx, projectId, sceneId, placementId);

      if (before.version !== input.version) {
        const [current] = await this.withFixtures(tx, [before]);

        throw AppError.versionConflict('placement', toPlacementDto(current!));
      }

      if (input.fixtureId && input.fixtureId !== before.fixtureId) {
        await this.catalog.requireActiveFixtures(tx, [input.fixtureId]);
      }

      const [after] = await tx
        .update(fixturePlacements)
        .set({
          ...(input.fixtureId && { fixtureId: input.fixtureId }),
          ...(typeof input.x === 'number' && { x: input.x }),
          ...(typeof input.y === 'number' && { y: input.y }),
          ...(input.aimDeg !== undefined && { aimDeg: input.aimDeg }),
          ...(input.intensity !== undefined && { intensity: input.intensity }),
          ...(input.label !== undefined && { label: input.label }),
          updatedAt: new Date(),
          updatedBy: actor.userId,
          version: sql`${fixturePlacements.version} + 1`,
        })
        .where(eq(fixturePlacements.id, placementId))
        .returning();

      await this.audit.record(tx, {
        action: 'fixture.placement_changed',
        targetType: 'fixture_placement',
        targetId: placementId,
        projectId,
        before: pickAudited(before),
        after: pickAudited(after!),
        metadata: { sceneId },
      });

      const [withFixture] = await this.withFixtures(tx, [after!]);

      return withFixture!;
    });

    return toPlacementDto(row);
  }

  async remove(projectId: string, sceneId: string, placementId: string): Promise<void> {
    await this.db.tenant(async (tx) => {
      const before = await this.requireRow(tx, projectId, sceneId, placementId);

      await tx.delete(fixturePlacements).where(eq(fixturePlacements.id, placementId));
      await this.audit.record(tx, {
        action: 'fixture.removed',
        targetType: 'fixture_placement',
        targetId: placementId,
        projectId,
        before: pickAudited(before),
        metadata: { sceneId },
      });
    });
  }

  /**
   * For the rendering module: the scene's current design, with fixture details, inside the
   * caller's transaction.
   */
  async listInTx(tx: Tx, sceneId: string): Promise<PlacementWithFixture[]> {
    const rows = await tx
      .select()
      .from(fixturePlacements)
      .where(eq(fixturePlacements.sceneId, sceneId))
      .orderBy(asc(fixturePlacements.createdAt), asc(fixturePlacements.id));

    return this.withFixtures(tx, rows);
  }

  /**
   * For BOMs: how many of each fixture are placed across the project's live scenes, inside the
   * caller's transaction.
   */
  async countByFixtureInTx(tx: Tx, projectId: string): Promise<Map<string, number>> {
    const sceneIds = await this.scenes.liveIdsInTx(tx, projectId);

    if (sceneIds.length === 0) {
      return new Map();
    }

    const rows = await tx
      .select({
        fixtureId: fixturePlacements.fixtureId,
        count: sql<number>`count(*)::int`,
      })
      .from(fixturePlacements)
      .where(inArray(fixturePlacements.sceneId, sceneIds))
      .groupBy(fixturePlacements.fixtureId);

    return new Map(rows.map((row) => [row.fixtureId, row.count]));
  }

  private async withFixtures(tx: Tx, rows: PlacementRow[]): Promise<PlacementWithFixture[]> {
    const fixtures = await this.catalog.findFixtures(
      tx,
      rows.map((row) => row.fixtureId),
    );

    return rows.map((row) => ({ ...row, fixture: fixtures.get(row.fixtureId)! }));
  }

  private async requireRow(
    tx: Tx,
    projectId: string,
    sceneId: string,
    placementId: string,
  ): Promise<PlacementRow> {
    await this.scenes.requireInTx(tx, projectId, sceneId);

    const [row] = await tx
      .select()
      .from(fixturePlacements)
      .where(and(eq(fixturePlacements.id, placementId), eq(fixturePlacements.sceneId, sceneId)))
      .for('update');

    if (!row) {
      throw AppError.notFound('placement');
    }

    return row;
  }

  private async requireReplay(tx: Tx, sceneId: string, id: string): Promise<PlacementWithFixture> {
    const [existing] = await tx
      .select()
      .from(fixturePlacements)
      .where(and(eq(fixturePlacements.id, id), eq(fixturePlacements.sceneId, sceneId)));

    if (!existing) {
      throw AppError.conflict('id_conflict', 'This id is already used. Generate a new one.');
    }

    const [withFixture] = await this.withFixtures(tx, [existing]);

    return withFixture!;
  }
}

function pickAudited(row: PlacementRow): Record<string, unknown> {
  return Object.fromEntries(AUDITED.map((key) => [key, row[key]]));
}

export function toPlacementDto(row: PlacementWithFixture): PlacementDto {
  return {
    id: row.id,
    sceneId: row.sceneId,
    fixture: {
      id: row.fixture.id,
      brandName: row.fixture.brandName,
      model: row.fixture.model,
      name: row.fixture.name,
      fixtureType: row.fixture.fixtureType,
      beamType: row.fixture.beamType,
      active: row.fixture.active,
    },
    x: row.x,
    y: row.y,
    aimDeg: row.aimDeg,
    intensity: row.intensity,
    label: row.label,
    version: row.version,
    updatedAt: row.updatedAt,
  };
}
