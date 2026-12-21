import { Injectable } from '@nestjs/common';
import { and, asc, eq, inArray, or, sql } from 'drizzle-orm';

import { AppError } from '../../common/errors/app-error.js';
import { newId } from '../../common/ids.js';
import { RequestContext } from '../../common/request-context.js';
import { DatabaseService, type Tx } from '../../database/database.service.js';
import {
  fixturePlacements,
  planFixturePlacements,
  planFixtures,
  planMarkers,
  planRunFixtures,
  planWireRuns,
  planZones,
  siteTransformers,
  siteWireRuns,
} from '../../database/schema/index.js';
import { AuditService } from '../audit/audit.service.js';
import { CatalogService } from '../catalog/catalog.service.js';
import { SiteSurveysService } from '../site/site-surveys.service.js';
import type {
  CreateMarkerDto,
  CreatePlanFixtureDto,
  CreatePlanRunDto,
  CreateZoneDto,
  LightingPlanDto,
  UpdateMarkerDto,
  UpdatePlanFixtureDto,
  UpdatePlanRunDto,
  UpdateZoneDto,
} from './lighting-plan.dto.js';
import { LightingPlansService, unprocessable } from './lighting-plans.service.js';
import type {
  PlanFixtureRow,
  PlanMarkerRow,
  PlanRow,
  PlanRunRow,
  PlanZoneRow,
} from './plan.reader.js';

/**
 * What is drawn on a lighting plan: zones, markers (transformers, hubs, notes), fixtures and wire
 * runs. Every write returns the whole plan, since moving one fixture can change run lengths,
 * zones and issues. Every change is audited against the project.
 */
@Injectable()
export class PlanItemsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly context: RequestContext,
    private readonly plans: LightingPlansService,
    private readonly surveys: SiteSurveysService,
    private readonly catalog: CatalogService,
  ) {}

  // Zones

  async createZone(projectId: string, input: CreateZoneDto): Promise<LightingPlanDto> {
    return this.write(projectId, async (tx, plan) => {
      const [created] = await tx
        .insert(planZones)
        .values({
          id: input.id ?? newId(),
          companyId: plan.companyId,
          planId: plan.id,
          name: input.name,
          color: input.color ?? null,
          points: input.points.map(point),
          notes: input.notes ?? null,
          ...this.stamp(true),
        })
        .onConflictDoNothing({ target: planZones.id })
        .returning();

      if (created) {
        await this.record(tx, projectId, 'zone_added', 'plan_zone', created.id, {
          after: auditedZone(created),
        });
      }
    });
  }

  async updateZone(
    projectId: string,
    zoneId: string,
    input: UpdateZoneDto,
  ): Promise<LightingPlanDto> {
    return this.write(projectId, async (tx, plan) => {
      const before = await this.requireZone(tx, plan, zoneId);

      await this.checkVersion(tx, plan, 'zone', before.version, input.version);

      const [after] = await tx
        .update(planZones)
        .set({
          ...(input.name ? { name: input.name } : {}),
          ...(input.color !== undefined ? { color: input.color } : {}),
          ...(input.points ? { points: input.points.map(point) } : {}),
          ...(input.notes !== undefined ? { notes: input.notes } : {}),
          ...this.stamp(false),
          version: sql`${planZones.version} + 1`,
        })
        .where(eq(planZones.id, zoneId))
        .returning();

      await this.record(tx, projectId, 'zone_updated', 'plan_zone', zoneId, {
        before: auditedZone(before),
        after: auditedZone(after!),
      });
    });
  }

  async removeZone(projectId: string, zoneId: string): Promise<void> {
    await this.write(
      projectId,
      async (tx, plan) => {
        const before = await this.requireZone(tx, plan, zoneId);

        await tx.delete(planZones).where(eq(planZones.id, zoneId));
        await this.record(tx, projectId, 'zone_removed', 'plan_zone', zoneId, {
          before: auditedZone(before),
        });
      },
      false,
    );
  }

  // Markers

  async createMarker(projectId: string, input: CreateMarkerDto): Promise<LightingPlanDto> {
    return this.write(projectId, async (tx, plan) => {
      const id = input.id ?? newId();

      if (await this.findRow(tx, planMarkers, plan.id, id)) {
        return;
      }

      if (input.kind === 'transformer') {
        await this.requireSurveyTransformer(tx, plan, input.transformerId);
      } else if (input.transformerId) {
        throw unprocessable(
          'transformerId',
          'not_a_transformer_marker',
          'Only transformer markers have a transformer',
        );
      }

      const [created] = await tx
        .insert(planMarkers)
        .values({
          id,
          companyId: plan.companyId,
          planId: plan.id,
          kind: input.kind,
          transformerId: input.kind === 'transformer' ? input.transformerId! : null,
          x: input.x,
          y: input.y,
          label: input.label ?? null,
          notes: input.notes ?? null,
          ...this.stamp(true),
        })
        .returning();

      await this.record(tx, projectId, 'marker_added', 'plan_marker', id, {
        after: auditedMarker(created!),
      });
    });
  }

  async updateMarker(
    projectId: string,
    markerId: string,
    input: UpdateMarkerDto,
  ): Promise<LightingPlanDto> {
    return this.write(projectId, async (tx, plan) => {
      const before = await this.requireMarker(tx, plan, markerId);

      await this.checkVersion(tx, plan, 'marker', before.version, input.version);

      const [after] = await tx
        .update(planMarkers)
        .set({
          ...(input.x !== undefined ? { x: input.x } : {}),
          ...(input.y !== undefined ? { y: input.y } : {}),
          ...(input.label !== undefined ? { label: input.label } : {}),
          ...(input.notes !== undefined ? { notes: input.notes } : {}),
          ...this.stamp(false),
          version: sql`${planMarkers.version} + 1`,
        })
        .where(eq(planMarkers.id, markerId))
        .returning();

      await this.record(tx, projectId, 'marker_updated', 'plan_marker', markerId, {
        before: auditedMarker(before),
        after: auditedMarker(after!),
      });
    });
  }

  async removeMarker(projectId: string, markerId: string): Promise<void> {
    await this.write(
      projectId,
      async (tx, plan) => {
        const before = await this.requireMarker(tx, plan, markerId);

        await tx.delete(planMarkers).where(eq(planMarkers.id, markerId));
        await this.record(tx, projectId, 'marker_removed', 'plan_marker', markerId, {
          before: auditedMarker(before),
        });
      },
      false,
    );
  }

  // Fixtures

  async createFixture(projectId: string, input: CreatePlanFixtureDto): Promise<LightingPlanDto> {
    return this.write(projectId, async (tx, plan) => {
      const id = input.id ?? newId();

      if (await this.findRow(tx, planFixtures, plan.id, id)) {
        return;
      }

      await this.catalog.requireActiveFixtures(tx, [input.fixtureId]);

      const [created] = await tx
        .insert(planFixtures)
        .values({
          id,
          companyId: plan.companyId,
          planId: plan.id,
          fixtureId: input.fixtureId,
          x: input.x,
          y: input.y,
          aimDeg: input.aimDeg ?? null,
          riseFt: input.riseFt ?? 0,
          label: input.label ?? null,
          notes: input.notes ?? null,
          ...this.stamp(true),
        })
        .returning();

      if (input.runId) {
        await this.setRun(tx, plan, id, input.runId);
      }

      if (input.placementIds?.length) {
        await this.setPlacements(tx, plan, created!, input.placementIds);
      }

      await this.record(tx, projectId, 'fixture_added', 'plan_fixture', id, {
        after: auditedFixture(created!),
        metadata: { runId: input.runId ?? null, placementIds: input.placementIds ?? [] },
      });
    });
  }

  async updateFixture(
    projectId: string,
    fixtureId: string,
    input: UpdatePlanFixtureDto,
  ): Promise<LightingPlanDto> {
    return this.write(projectId, async (tx, plan) => {
      const before = await this.requireFixture(tx, plan, fixtureId);

      await this.checkVersion(tx, plan, 'plan fixture', before.version, input.version);

      if (input.fixtureId && input.fixtureId !== before.fixtureId) {
        await this.catalog.requireActiveFixtures(tx, [input.fixtureId]);
      }

      const [after] = await tx
        .update(planFixtures)
        .set({
          ...(input.fixtureId ? { fixtureId: input.fixtureId } : {}),
          ...(input.x !== undefined ? { x: input.x } : {}),
          ...(input.y !== undefined ? { y: input.y } : {}),
          ...(input.aimDeg !== undefined ? { aimDeg: input.aimDeg } : {}),
          ...(input.riseFt !== undefined ? { riseFt: input.riseFt } : {}),
          ...(input.label !== undefined ? { label: input.label } : {}),
          ...(input.notes !== undefined ? { notes: input.notes } : {}),
          ...this.stamp(false),
          version: sql`${planFixtures.version} + 1`,
        })
        .where(eq(planFixtures.id, fixtureId))
        .returning();

      if (input.runId !== undefined) {
        await this.setRun(tx, plan, fixtureId, input.runId);
      }

      if (input.placementIds) {
        await this.setPlacements(tx, plan, after!, input.placementIds);
      } else if (after!.fixtureId !== before.fixtureId) {
        // Photos showing the old fixture no longer show this one.
        await tx
          .delete(planFixturePlacements)
          .where(eq(planFixturePlacements.planFixtureId, fixtureId));
      }

      await this.record(tx, projectId, 'fixture_updated', 'plan_fixture', fixtureId, {
        before: auditedFixture(before),
        after: auditedFixture(after!),
        metadata: {
          ...(input.runId !== undefined ? { runId: input.runId } : {}),
          ...(input.placementIds ? { placementIds: input.placementIds } : {}),
        },
      });
    });
  }

  async removeFixture(projectId: string, fixtureId: string): Promise<void> {
    await this.write(
      projectId,
      async (tx, plan) => {
        const before = await this.requireFixture(tx, plan, fixtureId);

        await tx.delete(planFixtures).where(eq(planFixtures.id, fixtureId));
        await this.record(tx, projectId, 'fixture_removed', 'plan_fixture', fixtureId, {
          before: auditedFixture(before),
        });
      },
      false,
    );
  }

  /**
   * For install jobs: writes a change the crew made on site into the plan, in the caller's
   * transaction, so the plan shows what is in the ground. Returns false when the project has no
   * plan (the change is still recorded on the job). Audited like any plan edit, with the source.
   */
  async applyAsBuiltInTx(
    tx: Tx,
    projectId: string,
    change: {
      kind: 'added' | 'moved' | 'removed' | 'replaced' | 'aimed';
      planFixtureId: string | null;
      fixtureId: string | null;
      x: number | null;
      y: number | null;
      aimDeg?: number | null;
      label?: string | null;
      source: { installJobId?: string; handoverId?: string; changeId: string };
    },
  ): Promise<{ applied: boolean; planFixtureId: string | null }> {
    const plan = await this.plans.requireInTx(tx, projectId, true).catch((error: unknown) => {
      if (error instanceof AppError && error.code === 'lighting_plan_not_found') {
        return null;
      }

      throw error;
    });

    if (!plan) {
      return { applied: false, planFixtureId: change.planFixtureId };
    }

    const metadata = { asBuilt: change.kind, ...change.source };

    if (change.kind === 'added') {
      if (change.x === null || change.y === null) {
        throw unprocessable(
          'x',
          'as_built_position_required',
          'Say where on the plan it went (x, y)',
        );
      }

      const id = change.planFixtureId ?? newId();

      if (!(await this.findRow(tx, planFixtures, plan.id, id))) {
        await this.catalog.requireActiveFixtures(tx, [change.fixtureId!]);

        const [created] = await tx
          .insert(planFixtures)
          .values({
            id,
            companyId: plan.companyId,
            planId: plan.id,
            fixtureId: change.fixtureId!,
            x: change.x,
            y: change.y,
            aimDeg: change.aimDeg ?? null,
            label: change.label ?? null,
            notes: 'Added during install',
            ...this.stamp(true),
          })
          .returning();

        await this.record(tx, projectId, 'fixture_added', 'plan_fixture', id, {
          after: auditedFixture(created!),
          metadata,
        });
      }

      await this.plans.touchInTx(tx, plan);

      return { applied: true, planFixtureId: id };
    }

    const before = await this.requireFixture(tx, plan, change.planFixtureId!);

    if (change.kind === 'removed') {
      await tx.delete(planFixtures).where(eq(planFixtures.id, before.id));
      await this.record(tx, projectId, 'fixture_removed', 'plan_fixture', before.id, {
        before: auditedFixture(before),
        metadata,
      });
    } else {
      if (change.kind === 'replaced') {
        await this.catalog.requireActiveFixtures(tx, [change.fixtureId!]);
      }

      const [after] = await tx
        .update(planFixtures)
        .set({
          ...(change.kind === 'replaced' ? { fixtureId: change.fixtureId! } : {}),
          ...(change.x !== null && change.y !== null ? { x: change.x, y: change.y } : {}),
          ...(change.aimDeg !== undefined ? { aimDeg: change.aimDeg } : {}),
          ...this.stamp(false),
          version: sql`${planFixtures.version} + 1`,
        })
        .where(eq(planFixtures.id, before.id))
        .returning();

      if (change.kind === 'replaced' && after!.fixtureId !== before.fixtureId) {
        // Photos showing the old fixture no longer show this one.
        await tx
          .delete(planFixturePlacements)
          .where(eq(planFixturePlacements.planFixtureId, before.id));
      }

      await this.record(tx, projectId, 'fixture_updated', 'plan_fixture', before.id, {
        before: auditedFixture(before),
        after: auditedFixture(after!),
        metadata,
      });
    }

    await this.plans.touchInTx(tx, plan);

    return { applied: true, planFixtureId: before.id };
  }

  /** For install jobs and handovers: the plan's fixtures (id, catalog fixture), if it has a plan. */
  async fixturesOfProjectInTx(
    tx: Tx,
    projectId: string,
  ): Promise<Array<{ id: string; fixtureId: string; label: string | null }> | null> {
    const plan = await this.plans.requireInTx(tx, projectId).catch(() => null);

    if (!plan) {
      return null;
    }

    return tx
      .select({ id: planFixtures.id, fixtureId: planFixtures.fixtureId, label: planFixtures.label })
      .from(planFixtures)
      .where(eq(planFixtures.planId, plan.id))
      .orderBy(asc(planFixtures.createdAt), asc(planFixtures.id));
  }

  // Runs

  async createRun(projectId: string, input: CreatePlanRunDto): Promise<LightingPlanDto> {
    return this.write(projectId, async (tx, plan) => {
      const id = input.id ?? newId();

      if (await this.findRow(tx, planWireRuns, plan.id, id)) {
        return;
      }

      const survey = await this.surveys.requireInTx(tx, projectId);
      const [wireRun] = await tx
        .select({ id: siteWireRuns.id })
        .from(siteWireRuns)
        .where(and(eq(siteWireRuns.id, input.wireRunId), eq(siteWireRuns.surveyId, survey.id)));

      if (!wireRun) {
        throw AppError.notFound('wire_run');
      }

      const [drawn] = await tx
        .select({ id: planWireRuns.id })
        .from(planWireRuns)
        .where(eq(planWireRuns.wireRunId, input.wireRunId));

      if (drawn) {
        throw AppError.conflict('run_already_drawn', 'This wire run is already on the plan', {
          runId: drawn.id,
        });
      }

      await tx.insert(planWireRuns).values({
        id,
        companyId: plan.companyId,
        planId: plan.id,
        wireRunId: input.wireRunId,
        path: (input.path ?? []).map(point),
        ...this.stamp(true),
      });

      if (input.fixtureIds) {
        await this.setRunFixtures(tx, plan, id, input.fixtureIds);
      }

      await this.record(tx, projectId, 'run_added', 'plan_wire_run', id, {
        after: { wireRunId: input.wireRunId, points: input.path?.length ?? 0 },
        metadata: { fixtureIds: input.fixtureIds ?? [] },
      });
    });
  }

  async updateRun(
    projectId: string,
    runId: string,
    input: UpdatePlanRunDto,
  ): Promise<LightingPlanDto> {
    return this.write(projectId, async (tx, plan) => {
      const before = await this.requireRun(tx, plan, runId);

      await this.checkVersion(tx, plan, 'plan wire run', before.version, input.version);
      await tx
        .update(planWireRuns)
        .set({
          ...(input.path ? { path: input.path.map(point) } : {}),
          ...this.stamp(false),
          version: sql`${planWireRuns.version} + 1`,
        })
        .where(eq(planWireRuns.id, runId));

      if (input.fixtureIds) {
        await this.setRunFixtures(tx, plan, runId, input.fixtureIds);
      }

      await this.record(tx, projectId, 'run_updated', 'plan_wire_run', runId, {
        before: { points: before.path.length },
        after: { points: input.path?.length ?? before.path.length },
        metadata: input.fixtureIds ? { fixtureIds: input.fixtureIds } : undefined,
      });
    });
  }

  /** Takes the run off the plan. Its fixtures stay, unwired; the survey run is left as it is. */
  async removeRun(projectId: string, runId: string): Promise<void> {
    await this.write(
      projectId,
      async (tx, plan) => {
        const before = await this.requireRun(tx, plan, runId);

        await tx.delete(planWireRuns).where(eq(planWireRuns.id, runId));
        await this.record(tx, projectId, 'run_removed', 'plan_wire_run', runId, {
          before: { wireRunId: before.wireRunId, points: before.path.length },
        });
      },
      false,
    );
  }

  /**
   * Runs `change` on the locked plan, marks the plan changed, and returns the plan as it is now.
   * Locking the plan keeps two edits from interleaving (one moving a fixture off a run while
   * another syncs it).
   */
  private async write(
    projectId: string,
    change: (tx: Tx, plan: PlanRow) => Promise<void>,
    view?: true,
  ): Promise<LightingPlanDto>;
  private async write(
    projectId: string,
    change: (tx: Tx, plan: PlanRow) => Promise<void>,
    view: false,
  ): Promise<void>;
  private async write(
    projectId: string,
    change: (tx: Tx, plan: PlanRow) => Promise<void>,
    view = true,
  ): Promise<LightingPlanDto | void> {
    this.context.requireActor();

    return this.db.tenant(async (tx) => {
      const plan = await this.plans.requireInTx(tx, projectId, true);

      await change(tx, plan);
      await this.plans.touchInTx(tx, plan);

      if (view) {
        return this.plans.viewInTx(tx, plan);
      }
    });
  }

  /** Puts a fixture on a run (off any other), or off its run with null. */
  private async setRun(tx: Tx, plan: PlanRow, fixtureId: string, runId: string | null) {
    await tx.delete(planRunFixtures).where(eq(planRunFixtures.planFixtureId, fixtureId));

    if (runId) {
      await this.requireRun(tx, plan, runId);
      await tx
        .insert(planRunFixtures)
        .values({ id: newId(), companyId: plan.companyId, runId, planFixtureId: fixtureId });
    }
  }

  /** Makes `fixtureIds` the run's fixtures, moving them off other runs. */
  private async setRunFixtures(tx: Tx, plan: PlanRow, runId: string, fixtureIds: string[]) {
    const ids = [...new Set(fixtureIds)];

    if (ids.length > 0) {
      const found = await tx
        .select({ id: planFixtures.id })
        .from(planFixtures)
        .where(and(eq(planFixtures.planId, plan.id), inArray(planFixtures.id, ids)));

      if (found.length !== ids.length) {
        const known = new Set(found.map((row) => row.id));

        throw unprocessable(
          'fixtureIds',
          'plan_fixture_not_found',
          `Not on this plan: ${ids.filter((id) => !known.has(id)).join(', ')}`,
        );
      }
    }

    await tx
      .delete(planRunFixtures)
      .where(
        ids.length > 0
          ? or(eq(planRunFixtures.runId, runId), inArray(planRunFixtures.planFixtureId, ids))
          : eq(planRunFixtures.runId, runId),
      );

    if (ids.length > 0) {
      await tx.insert(planRunFixtures).values(
        ids.map((planFixtureId) => ({
          id: newId(),
          companyId: plan.companyId,
          runId,
          planFixtureId,
        })),
      );
    }
  }

  /**
   * Links a plan fixture to its placements on this project's photos. Each must show the same
   * catalog fixture; one linked elsewhere moves here.
   */
  private async setPlacements(tx: Tx, plan: PlanRow, fixture: PlanFixtureRow, ids: string[]) {
    const unique = [...new Set(ids)];
    const found =
      unique.length === 0
        ? []
        : await tx
            .select({ id: fixturePlacements.id, fixtureId: fixturePlacements.fixtureId })
            .from(fixturePlacements)
            .where(
              and(
                eq(fixturePlacements.projectId, plan.projectId),
                inArray(fixturePlacements.id, unique),
              ),
            );

    if (found.length !== unique.length) {
      throw AppError.notFound('placement');
    }

    if (found.some((placement) => placement.fixtureId !== fixture.fixtureId)) {
      throw unprocessable(
        'placementIds',
        'placement_fixture_mismatch',
        'A placement shows a different fixture than this one',
      );
    }

    await tx
      .delete(planFixturePlacements)
      .where(
        unique.length > 0
          ? or(
              eq(planFixturePlacements.planFixtureId, fixture.id),
              inArray(planFixturePlacements.placementId, unique),
            )
          : eq(planFixturePlacements.planFixtureId, fixture.id),
      );

    if (unique.length > 0) {
      await tx.insert(planFixturePlacements).values(
        unique.map((placementId) => ({
          id: newId(),
          companyId: plan.companyId,
          planFixtureId: fixture.id,
          placementId,
        })),
      );
    }
  }

  /** A survey transformer of this project, not yet on the plan. */
  private async requireSurveyTransformer(tx: Tx, plan: PlanRow, transformerId?: string) {
    if (!transformerId) {
      throw unprocessable(
        'transformerId',
        'transformer_required',
        'Choose the survey transformer to place',
      );
    }

    const survey = await this.surveys.requireInTx(tx, plan.projectId);
    const [transformer] = await tx
      .select({ id: siteTransformers.id })
      .from(siteTransformers)
      .where(and(eq(siteTransformers.id, transformerId), eq(siteTransformers.surveyId, survey.id)));

    if (!transformer) {
      throw AppError.notFound('transformer');
    }

    const [placed] = await tx
      .select({ id: planMarkers.id })
      .from(planMarkers)
      .where(eq(planMarkers.transformerId, transformerId));

    if (placed) {
      throw AppError.conflict(
        'transformer_already_placed',
        'This transformer is already on the plan. Move its marker instead.',
        { markerId: placed.id },
      );
    }
  }

  private async checkVersion(
    tx: Tx,
    plan: PlanRow,
    entity: string,
    current: number,
    sent: number,
  ): Promise<void> {
    if (current !== sent) {
      throw AppError.versionConflict(entity, await this.plans.viewInTx(tx, plan));
    }
  }

  /** An item of this plan with this id, for replays of client-made ids. */
  private async findRow(
    tx: Tx,
    table: typeof planMarkers | typeof planFixtures | typeof planWireRuns,
    planId: string,
    id: string,
  ): Promise<boolean> {
    const [row] = await tx.select({ planId: table.planId }).from(table).where(eq(table.id, id));

    if (row && row.planId !== planId) {
      throw AppError.conflict('id_conflict', 'This id is already used. Generate a new one.');
    }

    return row !== undefined;
  }

  private async requireZone(tx: Tx, plan: PlanRow, id: string): Promise<PlanZoneRow> {
    const [row] = await tx
      .select()
      .from(planZones)
      .where(and(eq(planZones.id, id), eq(planZones.planId, plan.id)));

    if (!row) {
      throw AppError.notFound('plan_zone');
    }

    return row;
  }

  private async requireMarker(tx: Tx, plan: PlanRow, id: string): Promise<PlanMarkerRow> {
    const [row] = await tx
      .select()
      .from(planMarkers)
      .where(and(eq(planMarkers.id, id), eq(planMarkers.planId, plan.id)));

    if (!row) {
      throw AppError.notFound('plan_marker');
    }

    return row;
  }

  private async requireFixture(tx: Tx, plan: PlanRow, id: string): Promise<PlanFixtureRow> {
    const [row] = await tx
      .select()
      .from(planFixtures)
      .where(and(eq(planFixtures.id, id), eq(planFixtures.planId, plan.id)));

    if (!row) {
      throw AppError.notFound('plan_fixture');
    }

    return row;
  }

  private async requireRun(tx: Tx, plan: PlanRow, id: string): Promise<PlanRunRow> {
    const [row] = await tx
      .select()
      .from(planWireRuns)
      .where(and(eq(planWireRuns.id, id), eq(planWireRuns.planId, plan.id)));

    if (!row) {
      throw AppError.notFound('plan_wire_run');
    }

    return row;
  }

  private stamp(creating: boolean) {
    const userId = this.context.requireActor().userId;

    return creating
      ? { createdBy: userId, updatedBy: userId }
      : { updatedAt: new Date(), updatedBy: userId };
  }

  private async record(
    tx: Tx,
    projectId: string,
    action: string,
    targetType: string,
    targetId: string,
    details: {
      before?: Record<string, unknown>;
      after?: Record<string, unknown>;
      metadata?: Record<string, unknown>;
    },
  ): Promise<void> {
    await this.audit.record(tx, {
      action: `lighting_plan.${action}`,
      targetType,
      targetId,
      projectId,
      ...details,
    });
  }
}

/** Keeps only x and y, rounded to a hundredth of a unit. */
function point(value: { x: number; y: number }): { x: number; y: number } {
  return { x: Math.round(value.x * 100) / 100, y: Math.round(value.y * 100) / 100 };
}

function auditedZone(row: PlanZoneRow): Record<string, unknown> {
  return { name: row.name, color: row.color, points: row.points.length, notes: row.notes };
}

function auditedMarker(row: PlanMarkerRow): Record<string, unknown> {
  return {
    kind: row.kind,
    transformerId: row.transformerId,
    x: row.x,
    y: row.y,
    label: row.label,
    notes: row.notes,
  };
}

function auditedFixture(row: PlanFixtureRow): Record<string, unknown> {
  return {
    fixtureId: row.fixtureId,
    x: row.x,
    y: row.y,
    aimDeg: row.aimDeg,
    riseFt: row.riseFt,
    label: row.label,
    notes: row.notes,
  };
}
