import { Injectable } from '@nestjs/common';
import { asc, eq, sql } from 'drizzle-orm';

import { AppError } from '../../common/errors/app-error.js';
import { newId } from '../../common/ids.js';
import { RequestContext } from '../../common/request-context.js';
import { DatabaseService, type Tx } from '../../database/database.service.js';
import {
  sitePowerSources,
  siteSurveyAreas,
  siteSurveys,
  siteTransformers,
} from '../../database/schema/index.js';
import { AuditService } from '../audit/audit.service.js';
import { DomainEventsService } from '../jobs/events/domain-events.service.js';
import { ProjectsService } from '../projects/projects.service.js';
import type {
  CreateSurveyDto,
  PowerSourceDto,
  SurveyAreaDto,
  SurveyDto,
  UpdateSurveyDto,
} from './site-surveys.dto.js';
import { cableFt, loadWiring, toTransformerDto, toWireRunDto } from './wiring.reader.js';

export type SurveyRow = typeof siteSurveys.$inferSelect;

/** What the survey's wiring needs ordered: cable by gauge and the transformers. */
export interface SiteMaterials {
  wire: Array<{ gaugeAwg: number; cableFt: number; runCount: number }>;
  transformers: Array<{ accessoryId: string | null; label: string; capacityW: number }>;
}
export type SurveyAreaRow = typeof siteSurveyAreas.$inferSelect;
export type PowerSourceRow = typeof sitePowerSources.$inferSelect;
export type SiteTransformerRow = typeof siteTransformers.$inferSelect;

const EDITABLE = [
  'visitDate',
  'soilType',
  'hasIrrigation',
  'obstacles',
  'existingLighting',
  'accessNotes',
  'notes',
] as const;

/**
 * The site survey of a project: one per project, filled in on the visit. Every change is audited
 * against the project.
 */
@Injectable()
export class SiteSurveysService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly context: RequestContext,
    private readonly projects: ProjectsService,
    private readonly events: DomainEventsService,
  ) {}

  async create(projectId: string, input: CreateSurveyDto): Promise<SurveyDto> {
    const { companyId } = this.context.requireTenant();
    const actor = this.context.requireActor();
    const id = input.id ?? newId();

    return this.db.tenant(async (tx) => {
      await this.projects.requireInTx(tx, projectId, true);

      const [existing] = await tx
        .select()
        .from(siteSurveys)
        .where(eq(siteSurveys.projectId, projectId));

      if (existing) {
        if (existing.id === id) {
          return this.toDto(tx, existing);
        }

        throw AppError.conflict('survey_exists', 'This project already has a site survey', {
          surveyId: existing.id,
        });
      }

      const [created] = await tx
        .insert(siteSurveys)
        .values({
          ...pickEditable(input),
          id,
          companyId,
          projectId,
          createdBy: actor.userId,
          updatedBy: actor.userId,
        })
        .onConflictDoNothing({ target: siteSurveys.id })
        .returning();

      if (!created) {
        throw AppError.conflict('id_conflict', 'This id is already used. Generate a new one.');
      }

      await this.audit.record(tx, {
        action: 'site_survey.created',
        targetType: 'site_survey',
        targetId: id,
        projectId,
        after: pickAudited(created),
      });

      return this.toDto(tx, created);
    });
  }

  async get(projectId: string): Promise<SurveyDto> {
    return this.db.tenant(async (tx) => this.toDto(tx, await this.requireInTx(tx, projectId)));
  }

  async update(projectId: string, input: UpdateSurveyDto): Promise<SurveyDto> {
    const actor = this.context.requireActor();

    return this.db.tenant(async (tx) => {
      const before = await this.requireInTx(tx, projectId, true);

      if (before.version !== input.version) {
        throw AppError.versionConflict('site survey', await this.toDto(tx, before));
      }

      const status = input.status ?? before.status;
      const completing = status === 'completed' && before.status !== 'completed';
      const [after] = await tx
        .update(siteSurveys)
        .set({
          ...pickEditable(input),
          status,
          completedAt: status === 'completed' ? (before.completedAt ?? new Date()) : null,
          completedBy: status === 'completed' ? (before.completedBy ?? actor.userId) : null,
          updatedAt: new Date(),
          updatedBy: actor.userId,
          version: sql`${siteSurveys.version} + 1`,
        })
        .where(eq(siteSurveys.id, before.id))
        .returning();

      await this.audit.record(tx, {
        action: completing ? 'site_survey.completed' : 'site_survey.updated',
        targetType: 'site_survey',
        targetId: before.id,
        projectId,
        before: pickAudited(before),
        after: pickAudited(after!),
      });

      if (completing) {
        await this.events.publish(tx, {
          type: 'site_survey.completed',
          projectId,
          data: { surveyId: before.id, projectId },
        });
      }

      return this.toDto(tx, after!);
    });
  }

  /** Deletes the survey with everything recorded on it. */
  async remove(projectId: string): Promise<void> {
    await this.db.tenant(async (tx) => {
      const before = await this.requireInTx(tx, projectId, true);

      await tx.delete(siteSurveys).where(eq(siteSurveys.id, before.id));
      await this.audit.record(tx, {
        action: 'site_survey.deleted',
        targetType: 'site_survey',
        targetId: before.id,
        projectId,
        before: pickAudited(before),
      });
    });
  }

  /**
   * For this module and others: the survey of a live project in the current company. Throws 404
   * `project_not_found` or `site_survey_not_found`.
   */
  async requireInTx(tx: Tx, projectId: string, forUpdate = false): Promise<SurveyRow> {
    await this.projects.requireInTx(tx, projectId);

    const query = tx.select().from(siteSurveys).where(eq(siteSurveys.projectId, projectId));
    const [row] = forUpdate ? await query.for('update') : await query;

    if (!row) {
      throw AppError.notFound('site_survey');
    }

    return row;
  }

  /** For other modules: the project's survey, or null when it has none. */
  async findInTx(tx: Tx, projectId: string): Promise<SurveyRow | null> {
    const [row] = await tx.select().from(siteSurveys).where(eq(siteSurveys.projectId, projectId));

    return row ?? null;
  }

  /** For the asset register: the transformers on the project's survey, oldest first. */
  async transformersInTx(tx: Tx, projectId: string): Promise<SiteTransformerRow[]> {
    const survey = await this.findInTx(tx, projectId);

    if (!survey) {
      return [];
    }

    return tx
      .select()
      .from(siteTransformers)
      .where(eq(siteTransformers.surveyId, survey.id))
      .orderBy(asc(siteTransformers.createdAt), asc(siteTransformers.id));
  }

  /** For BOMs: what the project's survey wiring needs ordered. Null when there is no survey. */
  async materialsInTx(tx: Tx, projectId: string): Promise<SiteMaterials | null> {
    const [survey] = await tx
      .select()
      .from(siteSurveys)
      .where(eq(siteSurveys.projectId, projectId));

    if (!survey) {
      return null;
    }

    const wiring = await loadWiring(tx, survey.id);
    const byGauge = new Map<number, { cableFt: number; runCount: number }>();

    for (const run of wiring.runs) {
      const feet = cableFt(run);

      if (feet === 0) {
        continue;
      }

      const total = byGauge.get(run.gaugeAwg) ?? { cableFt: 0, runCount: 0 };

      byGauge.set(run.gaugeAwg, { cableFt: total.cableFt + feet, runCount: total.runCount + 1 });
    }

    return {
      wire: [...byGauge]
        .sort(([a], [b]) => b - a)
        .map(([gaugeAwg, total]) => ({ gaugeAwg, ...total })),
      transformers: wiring.transformers.map((row) => ({
        accessoryId: row.accessoryId,
        label: row.label,
        capacityW: row.capacityW,
      })),
    };
  }

  /** Marks the survey changed when something recorded on it changes. */
  async touchInTx(tx: Tx, survey: SurveyRow): Promise<void> {
    await tx
      .update(siteSurveys)
      .set({ updatedAt: new Date(), updatedBy: this.context.actor?.userId ?? null })
      .where(eq(siteSurveys.id, survey.id));
  }

  async toDto(tx: Tx, row: SurveyRow): Promise<SurveyDto> {
    const areas = await tx
      .select()
      .from(siteSurveyAreas)
      .where(eq(siteSurveyAreas.surveyId, row.id))
      .orderBy(asc(siteSurveyAreas.createdAt), asc(siteSurveyAreas.id));
    const powerSources = await tx
      .select()
      .from(sitePowerSources)
      .where(eq(sitePowerSources.surveyId, row.id))
      .orderBy(asc(sitePowerSources.createdAt), asc(sitePowerSources.id));
    const wiring = await loadWiring(tx, row.id);

    return {
      id: row.id,
      projectId: row.projectId,
      status: row.status,
      visitDate: row.visitDate,
      soilType: row.soilType,
      hasIrrigation: row.hasIrrigation,
      obstacles: row.obstacles,
      existingLighting: row.existingLighting,
      accessNotes: row.accessNotes,
      notes: row.notes,
      completedAt: row.completedAt,
      completedBy: row.completedBy,
      areas: areas.map(toSurveyAreaDto),
      powerSources: powerSources.map(toPowerSourceDto),
      transformers: wiring.transformers.map(toTransformerDto),
      wireRuns: wiring.runs.map(toWireRunDto),
      version: row.version,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }
}

type EditableValues = Partial<Pick<SurveyRow, (typeof EDITABLE)[number]>>;

function pickEditable(input: CreateSurveyDto | UpdateSurveyDto): EditableValues {
  const values: Record<string, unknown> = {};

  for (const key of EDITABLE) {
    if (input[key] !== undefined) {
      values[key] = input[key];
    }
  }

  return values as EditableValues;
}

function pickAudited(row: SurveyRow): Record<string, unknown> {
  return { status: row.status, ...Object.fromEntries(EDITABLE.map((key) => [key, row[key]])) };
}

export function toSurveyAreaDto(row: SurveyAreaRow): SurveyAreaDto {
  return {
    id: row.id,
    name: row.name,
    kind: row.kind,
    lengthFt: row.lengthFt,
    widthFt: row.widthFt,
    heightFt: row.heightFt,
    areaSqFt:
      row.lengthFt !== null && row.widthFt !== null
        ? Math.round(row.lengthFt * row.widthFt * 10) / 10
        : null,
    photoMediaId: row.photoMediaId,
    notes: row.notes,
    version: row.version,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function toPowerSourceDto(row: PowerSourceRow): PowerSourceDto {
  return {
    id: row.id,
    label: row.label,
    kind: row.kind,
    location: row.location,
    voltage: row.voltage,
    circuitAmps: row.circuitAmps,
    gfci: row.gfci,
    dedicatedCircuit: row.dedicatedCircuit,
    weatherproofCover: row.weatherproofCover,
    photoMediaId: row.photoMediaId,
    notes: row.notes,
    version: row.version,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}
