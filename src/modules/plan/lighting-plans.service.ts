import { HttpStatus, Injectable } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';

import { AppError } from '../../common/errors/app-error.js';
import { newId } from '../../common/ids.js';
import { RequestContext } from '../../common/request-context.js';
import { DatabaseService, type Tx } from '../../database/database.service.js';
import {
  lightingPlans,
  planZones,
  siteWireRunFixtures,
  siteWireRuns,
  type PlanBaseKind,
} from '../../database/schema/index.js';
import { AuditService } from '../audit/audit.service.js';
import { CustomersService } from '../customers/customers.service.js';
import type { DocumentRequestedDto } from '../documents/documents.dto.js';
import { DocumentsService } from '../documents/documents.service.js';
import { toJobDto } from '../jobs/jobs.controller.js';
import { MediaService } from '../media/media.service.js';
import { ProjectsService } from '../projects/projects.service.js';
import { ElectricalCheckService } from '../site/electrical-check.service.js';
import { SiteSurveysService } from '../site/site-surveys.service.js';
import { loadWiring } from '../site/wiring.reader.js';
import type {
  CreatePlanDto,
  LightingPlanDto,
  PlanSyncResultDto,
  SyncPlanDto,
  UpdatePlanDto,
} from './lighting-plan.dto.js';
import { feetPerUnitFrom } from './plan-geometry.js';
import { buildPlanView, layoutPlanRun, markersByTransformer, surveyMatches } from './plan-view.js';
import { loadPlanItems, type PlanRow } from './plan.reader.js';

/** A blank grid is 200 × 150 ft unless sized. */
const BLANK_SIZE = { width: 200, height: 150 };

const AUDITED = [
  'baseKind',
  'baseMediaId',
  'width',
  'height',
  'feetPerUnit',
  'northDeg',
  'notes',
] as const;

/**
 * The top-down lighting plan of a project: one per project, drawn over a blank grid, a satellite
 * image or a site drawing. Lengths are measured from the drawing when read; sending them to the
 * survey is an explicit step (`sync`). Every change is audited against the project.
 */
@Injectable()
export class LightingPlansService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly context: RequestContext,
    private readonly projects: ProjectsService,
    private readonly media: MediaService,
    private readonly surveys: SiteSurveysService,
    private readonly electrical: ElectricalCheckService,
    private readonly documents: DocumentsService,
    private readonly customers: CustomersService,
  ) {}

  async create(projectId: string, input: CreatePlanDto): Promise<LightingPlanDto> {
    const { companyId } = this.context.requireTenant();
    const actor = this.context.requireActor();
    const id = input.id ?? newId();

    return this.db.tenant(async (tx) => {
      await this.projects.requireInTx(tx, projectId, true);

      const existing = await this.findInTx(tx, projectId);

      if (existing) {
        if (existing.id === id) {
          return this.viewInTx(tx, existing);
        }

        throw AppError.conflict('plan_exists', 'This project already has a lighting plan', {
          planId: existing.id,
        });
      }

      const base = await this.resolveBase(tx, projectId, input, null);
      const [created] = await tx
        .insert(lightingPlans)
        .values({
          id,
          companyId,
          projectId,
          ...base,
          feetPerUnit: resolveScale(input) ?? 1,
          northDeg: input.northDeg ?? null,
          notes: input.notes ?? null,
          createdBy: actor.userId,
          updatedBy: actor.userId,
        })
        .onConflictDoNothing({ target: lightingPlans.id })
        .returning();

      if (!created) {
        throw AppError.conflict('id_conflict', 'This id is already used. Generate a new one.');
      }

      await this.audit.record(tx, {
        action: 'lighting_plan.created',
        targetType: 'lighting_plan',
        targetId: id,
        projectId,
        after: pickAudited(created),
      });

      return this.viewInTx(tx, created);
    });
  }

  async get(projectId: string): Promise<LightingPlanDto> {
    return this.db.tenant(async (tx) => this.viewInTx(tx, await this.requireInTx(tx, projectId)));
  }

  async update(projectId: string, input: UpdatePlanDto): Promise<LightingPlanDto> {
    const actor = this.context.requireActor();

    return this.db.tenant(async (tx) => {
      const before = await this.requireInTx(tx, projectId, true);

      if (before.version !== input.version) {
        throw AppError.versionConflict('lighting plan', await this.viewInTx(tx, before));
      }

      const baseChanged =
        input.baseKind !== undefined ||
        input.baseMediaId !== undefined ||
        input.width !== undefined ||
        input.height !== undefined;
      const base = baseChanged ? await this.resolveBase(tx, projectId, input, before) : {};
      const feetPerUnit = resolveScale(input);
      const [after] = await tx
        .update(lightingPlans)
        .set({
          ...base,
          ...(feetPerUnit !== undefined ? { feetPerUnit } : {}),
          ...(input.northDeg !== undefined ? { northDeg: input.northDeg } : {}),
          ...(input.notes !== undefined ? { notes: input.notes } : {}),
          updatedAt: new Date(),
          updatedBy: actor.userId,
          version: sql`${lightingPlans.version} + 1`,
        })
        .where(eq(lightingPlans.id, before.id))
        .returning();

      await this.audit.record(tx, {
        action: 'lighting_plan.updated',
        targetType: 'lighting_plan',
        targetId: before.id,
        projectId,
        before: pickAudited(before),
        after: pickAudited(after!),
      });

      return this.viewInTx(tx, after!);
    });
  }

  /** Deletes the plan and everything drawn on it. The survey is left as it is. */
  async remove(projectId: string): Promise<void> {
    await this.db.tenant(async (tx) => {
      const before = await this.requireInTx(tx, projectId, true);

      await tx.delete(lightingPlans).where(eq(lightingPlans.id, before.id));
      await this.audit.record(tx, {
        action: 'lighting_plan.deleted',
        targetType: 'lighting_plan',
        targetId: before.id,
        projectId,
        before: pickAudited(before),
      });
    });
  }

  /**
   * Sends the plan's measurements to the survey: each drawn run's fixtures, in order, with the
   * cable between them and each leg, replace that survey run's list. The voltage-drop check and
   * the BOM then work from the drawing. Runs whose transformer is not placed, or with no fixtures
   * on the plan, are skipped (the survey keeps what it has).
   */
  async sync(projectId: string, input: SyncPlanDto): Promise<PlanSyncResultDto> {
    const { companyId } = this.context.requireTenant();
    const actor = this.context.requireActor();

    return this.db.tenant(async (tx) => {
      const plan = await this.requireInTx(tx, projectId, true);
      const survey = await this.surveys.requireInTx(tx, projectId, true);
      const items = await loadPlanItems(tx, plan.id);
      const wiring = await loadWiring(tx, survey.id);
      const surveyRuns = new Map(wiring.runs.map((run) => [run.id, run]));
      const markers = markersByTransformer(items.markers);
      const fixtures = new Map(items.fixtures.map((fixture) => [fixture.id, fixture]));
      const catalogIdOf = new Map(items.fixtures.map((f) => [f.id, f.fixtureId]));
      const only = input.runIds ? new Set(input.runIds) : null;
      const synced: string[] = [];
      const changed: string[] = [];
      const skipped: Array<{ runId: string; reason: string }> = [];

      for (const run of items.runs) {
        if (only && !only.has(run.id)) {
          continue;
        }

        const surveyRun = surveyRuns.get(run.wireRunId)!;
        const layout = layoutPlanRun(plan, items, run, markers.get(surveyRun.transformerId));

        if (!layout) {
          skipped.push({ runId: run.id, reason: 'transformer_not_placed' });
          continue;
        }

        if (layout.stops.length === 0) {
          skipped.push({ runId: run.id, reason: 'no_fixtures' });
          continue;
        }

        if (surveyMatches(layout, surveyRun, catalogIdOf)) {
          synced.push(run.id);
          continue;
        }

        await tx.delete(siteWireRunFixtures).where(eq(siteWireRunFixtures.runId, surveyRun.id));
        await tx.insert(siteWireRunFixtures).values(
          layout.stops.map((stop, position) => {
            const fixture = fixtures.get(stop.id)!;

            return {
              id: newId(),
              companyId,
              runId: surveyRun.id,
              position,
              fixtureId: fixture.fixtureId,
              quantity: 1,
              distanceFt: stop.distanceFt,
              legFt: stop.legFt,
              label: fixture.label,
              planFixtureId: fixture.id,
            };
          }),
        );
        await tx
          .update(siteWireRuns)
          .set({
            updatedAt: new Date(),
            updatedBy: actor.userId,
            version: sql`${siteWireRuns.version} + 1`,
          })
          .where(eq(siteWireRuns.id, surveyRun.id));
        await this.audit.record(tx, {
          action: 'site_survey.wire_run_updated',
          targetType: 'site_wire_run',
          targetId: surveyRun.id,
          projectId,
          before: { fixtures: surveyRun.fixtures.length, cableFt: cableOf(surveyRun.fixtures) },
          after: { fixtures: layout.stops.length, cableFt: layout.cableFt },
          metadata: { reason: 'lighting_plan', planRunId: run.id },
        });
        synced.push(run.id);
        changed.push(run.id);
      }

      if (changed.length > 0) {
        await this.surveys.touchInTx(tx, survey);
        await this.audit.record(tx, {
          action: 'lighting_plan.synced_to_survey',
          targetType: 'lighting_plan',
          targetId: plan.id,
          projectId,
          metadata: { runIds: changed, skipped },
        });
      }

      return { synced, skipped, plan: await this.viewInTx(tx, plan) };
    });
  }

  /**
   * Requests the installer plan PDF: the drawing with numbered fixtures, the fixture schedule, the
   * runs and the transformers, no prices. The worker makes it (`document.render`).
   */
  async requestPdf(projectId: string, idempotencyKey?: string): Promise<DocumentRequestedDto> {
    return this.db.tenant(async (tx) => {
      const plan = await this.requireInTx(tx, projectId);
      const project = await this.projects.requireInTx(tx, plan.projectId);
      const client = project.propertyId
        ? (await this.customers.clientSummaries(tx, [project.propertyId])).get(project.propertyId)
        : undefined;
      const { document, job } = await this.documents.createInTx(tx, {
        projectId,
        customerId: client?.customerId ?? null,
        kind: 'lighting_plan',
        title: `Lighting plan: ${project.name}`,
        idempotencyKey,
      });

      return { document: await this.documents.toDtoInTx(tx, document), job: toJobDto(job) };
    });
  }

  /**
   * For this module and others: the plan of a live project in the current company. Throws 404
   * `project_not_found` or `lighting_plan_not_found`.
   */
  async requireInTx(tx: Tx, projectId: string, forUpdate = false): Promise<PlanRow> {
    await this.projects.requireInTx(tx, projectId);

    const query = tx.select().from(lightingPlans).where(eq(lightingPlans.projectId, projectId));
    const [row] = forUpdate ? await query.for('update') : await query;

    if (!row) {
      throw AppError.notFound('lighting_plan');
    }

    return row;
  }

  /**
   * For other modules: the zone of a project's lighting plan with this id, or null (no plan, or
   * the zone is on another project's plan). Smart controls match controller zones to it.
   */
  async zoneInTx(
    tx: Tx,
    projectId: string,
    zoneId: string,
  ): Promise<{ id: string; name: string } | null> {
    const [zone] = await tx
      .select({ id: planZones.id, name: planZones.name })
      .from(planZones)
      .innerJoin(lightingPlans, eq(lightingPlans.id, planZones.planId))
      .where(and(eq(planZones.id, zoneId), eq(lightingPlans.projectId, projectId)));

    return zone ?? null;
  }

  /** Marks the plan changed when something drawn on it changes. */
  async touchInTx(tx: Tx, plan: PlanRow): Promise<void> {
    await tx
      .update(lightingPlans)
      .set({ updatedAt: new Date(), updatedBy: this.context.actor?.userId ?? null })
      .where(eq(lightingPlans.id, plan.id));
  }

  /** The plan as the app draws it, with lengths, zones, voltages and issues. */
  async viewInTx(tx: Tx, plan: PlanRow): Promise<LightingPlanDto> {
    const survey = await this.surveys.findInTx(tx, plan.projectId);
    const baseMedia = plan.baseMediaId
      ? await this.media.requireInTx(tx, plan.projectId, plan.baseMediaId).catch(() => null)
      : null;

    return buildPlanView({
      plan,
      items: await loadPlanItems(tx, plan.id),
      wiring: survey ? await loadWiring(tx, survey.id) : null,
      check: survey ? await this.electrical.checkInTx(tx, survey) : null,
      imageUrl: baseMedia ? await this.media.downloadUrl(baseMedia) : null,
    });
  }

  private async findInTx(tx: Tx, projectId: string): Promise<PlanRow | null> {
    const [row] = await tx
      .select()
      .from(lightingPlans)
      .where(eq(lightingPlans.projectId, projectId));

    return row ?? null;
  }

  /**
   * The base layer: a blank grid, or an uploaded image of the project whose pixels are the plan
   * units. A satellite or drawing base needs an image; a blank one has none.
   */
  private async resolveBase(
    tx: Tx,
    projectId: string,
    input: Pick<CreatePlanDto, 'baseKind' | 'baseMediaId' | 'width' | 'height'>,
    before: PlanRow | null,
  ): Promise<{
    baseKind: PlanBaseKind;
    baseMediaId: string | null;
    width: number;
    height: number;
  }> {
    const mediaId =
      input.baseMediaId !== undefined ? input.baseMediaId : (before?.baseMediaId ?? null);
    const kind: PlanBaseKind =
      input.baseKind ??
      (mediaId ? (before && before.baseKind !== 'blank' ? before.baseKind : 'satellite') : 'blank');

    if (kind === 'blank' && mediaId) {
      throw unprocessable('baseMediaId', 'blank_base_has_image', 'A blank grid has no image');
    }

    if (kind !== 'blank' && !mediaId) {
      throw unprocessable('baseMediaId', 'base_image_required', `A ${kind} base needs an image`);
    }

    if (!mediaId) {
      return {
        baseKind: kind,
        baseMediaId: null,
        width: input.width ?? before?.width ?? BLANK_SIZE.width,
        height: input.height ?? before?.height ?? BLANK_SIZE.height,
      };
    }

    const media = await this.media.requireInTx(tx, projectId, mediaId);

    if (media.status !== 'ready') {
      throw unprocessable('baseMediaId', 'media_not_ready', 'Finish uploading the image first');
    }

    const sameImage = before?.baseMediaId === mediaId;
    const width = input.width ?? media.width ?? (sameImage ? before.width : undefined);
    const height = input.height ?? media.height ?? (sameImage ? before.height : undefined);

    if (!width || !height) {
      throw unprocessable(
        'width',
        'size_required',
        "Send width and height: the image's size in pixels is not known",
      );
    }

    return { baseKind: kind, baseMediaId: mediaId, width, height };
  }
}

/** The scale sent, as feet per plan unit; undefined when none was sent. */
function resolveScale(input: Pick<CreatePlanDto, 'feetPerUnit' | 'scale'>): number | undefined {
  if (input.scale && input.feetPerUnit !== undefined) {
    throw unprocessable('scale', 'scale_twice', 'Send feetPerUnit or scale, not both');
  }

  if (!input.scale) {
    return input.feetPerUnit;
  }

  try {
    return feetPerUnitFrom(input.scale.a, input.scale.b, input.scale.distanceFt);
  } catch {
    throw unprocessable('scale', 'scale_points_same', 'Draw the scale line between two points');
  }
}

function cableOf(entries: Array<{ distanceFt: number; legFt: number; quantity: number }>): number {
  return (
    Math.round(entries.reduce((sum, e) => sum + e.distanceFt + e.legFt * e.quantity, 0) * 10) / 10
  );
}

export function unprocessable(field: string, code: string, message: string): AppError {
  return new AppError(HttpStatus.UNPROCESSABLE_ENTITY, code, message, {
    errors: [{ field, messages: [message] }],
  });
}

function pickAudited(row: PlanRow): Record<string, unknown> {
  return Object.fromEntries(AUDITED.map((key) => [key, row[key]]));
}
