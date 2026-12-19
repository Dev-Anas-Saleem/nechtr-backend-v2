import { Injectable } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';

import { AppError } from '../../common/errors/app-error.js';
import { newId } from '../../common/ids.js';
import { RequestContext } from '../../common/request-context.js';
import { DatabaseService, type Tx } from '../../database/database.service.js';
import {
  sitePowerSources,
  siteSurveyAreas,
  siteTransformers,
} from '../../database/schema/index.js';
import { AuditService } from '../audit/audit.service.js';
import { MediaService } from '../media/media.service.js';
import type {
  CreatePowerSourceDto,
  CreateSurveyAreaDto,
  PowerSourceDto,
  SurveyAreaDto,
  UpdatePowerSourceDto,
  UpdateSurveyAreaDto,
} from './site-surveys.dto.js';
import {
  SiteSurveysService,
  toPowerSourceDto,
  toSurveyAreaDto,
  type PowerSourceRow,
  type SurveyAreaRow,
} from './site-surveys.service.js';

const AREA_FIELDS = ['name', 'kind', 'lengthFt', 'widthFt', 'heightFt', 'photoMediaId', 'notes'];
const POWER_FIELDS = [
  'label',
  'kind',
  'location',
  'voltage',
  'circuitAmps',
  'gfci',
  'dedicatedCircuit',
  'weatherproofCover',
  'photoMediaId',
  'notes',
];

/** Fields a PATCH cannot clear: a null leaves them unchanged. */
const REQUIRED = new Set(['name', 'kind', 'label', 'voltage']);

/** What was measured and where power comes from, on a project's site survey. */
@Injectable()
export class SurveyItemsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly context: RequestContext,
    private readonly surveys: SiteSurveysService,
    private readonly media: MediaService,
  ) {}

  async createArea(projectId: string, input: CreateSurveyAreaDto): Promise<SurveyAreaDto> {
    const { companyId } = this.context.requireTenant();
    const actor = this.context.requireActor();
    const id = input.id ?? newId();

    return this.db.tenant(async (tx) => {
      const survey = await this.surveys.requireInTx(tx, projectId, true);

      await this.checkPhoto(tx, projectId, input.photoMediaId);

      const [created] = await tx
        .insert(siteSurveyAreas)
        .values({
          ...(pick(input, AREA_FIELDS) as Partial<SurveyAreaRow>),
          id,
          companyId,
          surveyId: survey.id,
          name: input.name,
          kind: input.kind,
          createdBy: actor.userId,
          updatedBy: actor.userId,
        })
        .onConflictDoNothing({ target: siteSurveyAreas.id })
        .returning();

      if (!created) {
        return toSurveyAreaDto(await this.requireArea(tx, survey.id, id));
      }

      await this.audit.record(tx, {
        action: 'site_survey.area_added',
        targetType: 'site_survey_area',
        targetId: id,
        projectId,
        after: pick(created, AREA_FIELDS),
      });
      await this.surveys.touchInTx(tx, survey);

      return toSurveyAreaDto(created);
    });
  }

  async updateArea(
    projectId: string,
    areaId: string,
    input: UpdateSurveyAreaDto,
  ): Promise<SurveyAreaDto> {
    const actor = this.context.requireActor();

    return this.db.tenant(async (tx) => {
      const survey = await this.surveys.requireInTx(tx, projectId, true);
      const before = await this.requireArea(tx, survey.id, areaId);

      if (before.version !== input.version) {
        throw AppError.versionConflict('area', toSurveyAreaDto(before));
      }

      await this.checkPhoto(tx, projectId, input.photoMediaId);

      const [after] = await tx
        .update(siteSurveyAreas)
        .set({
          ...(pick(input, AREA_FIELDS, true) as Partial<SurveyAreaRow>),
          updatedAt: new Date(),
          updatedBy: actor.userId,
          version: sql`${siteSurveyAreas.version} + 1`,
        })
        .where(eq(siteSurveyAreas.id, areaId))
        .returning();

      await this.audit.record(tx, {
        action: 'site_survey.area_updated',
        targetType: 'site_survey_area',
        targetId: areaId,
        projectId,
        before: pick(before, AREA_FIELDS),
        after: pick(after!, AREA_FIELDS),
      });
      await this.surveys.touchInTx(tx, survey);

      return toSurveyAreaDto(after!);
    });
  }

  async removeArea(projectId: string, areaId: string): Promise<void> {
    await this.db.tenant(async (tx) => {
      const survey = await this.surveys.requireInTx(tx, projectId, true);
      const before = await this.requireArea(tx, survey.id, areaId);

      await tx.delete(siteSurveyAreas).where(eq(siteSurveyAreas.id, areaId));
      await this.audit.record(tx, {
        action: 'site_survey.area_removed',
        targetType: 'site_survey_area',
        targetId: areaId,
        projectId,
        before: pick(before, AREA_FIELDS),
      });
      await this.surveys.touchInTx(tx, survey);
    });
  }

  async createPowerSource(projectId: string, input: CreatePowerSourceDto): Promise<PowerSourceDto> {
    const { companyId } = this.context.requireTenant();
    const actor = this.context.requireActor();
    const id = input.id ?? newId();

    return this.db.tenant(async (tx) => {
      const survey = await this.surveys.requireInTx(tx, projectId, true);

      await this.checkPhoto(tx, projectId, input.photoMediaId);

      const [created] = await tx
        .insert(sitePowerSources)
        .values({
          ...(pick(input, POWER_FIELDS) as Partial<PowerSourceRow>),
          id,
          companyId,
          surveyId: survey.id,
          label: input.label,
          kind: input.kind,
          createdBy: actor.userId,
          updatedBy: actor.userId,
        })
        .onConflictDoNothing({ target: sitePowerSources.id })
        .returning();

      if (!created) {
        return toPowerSourceDto(await this.requirePowerSourceInTx(tx, survey.id, id));
      }

      await this.audit.record(tx, {
        action: 'site_survey.power_source_added',
        targetType: 'site_power_source',
        targetId: id,
        projectId,
        after: pick(created, POWER_FIELDS),
      });
      await this.surveys.touchInTx(tx, survey);

      return toPowerSourceDto(created);
    });
  }

  async updatePowerSource(
    projectId: string,
    sourceId: string,
    input: UpdatePowerSourceDto,
  ): Promise<PowerSourceDto> {
    const actor = this.context.requireActor();

    return this.db.tenant(async (tx) => {
      const survey = await this.surveys.requireInTx(tx, projectId, true);
      const before = await this.requirePowerSourceInTx(tx, survey.id, sourceId);

      if (before.version !== input.version) {
        throw AppError.versionConflict('power source', toPowerSourceDto(before));
      }

      await this.checkPhoto(tx, projectId, input.photoMediaId);

      const [after] = await tx
        .update(sitePowerSources)
        .set({
          ...(pick(input, POWER_FIELDS, true) as Partial<PowerSourceRow>),
          updatedAt: new Date(),
          updatedBy: actor.userId,
          version: sql`${sitePowerSources.version} + 1`,
        })
        .where(eq(sitePowerSources.id, sourceId))
        .returning();

      await this.audit.record(tx, {
        action: 'site_survey.power_source_updated',
        targetType: 'site_power_source',
        targetId: sourceId,
        projectId,
        before: pick(before, POWER_FIELDS),
        after: pick(after!, POWER_FIELDS),
      });
      await this.surveys.touchInTx(tx, survey);

      return toPowerSourceDto(after!);
    });
  }

  async removePowerSource(projectId: string, sourceId: string): Promise<void> {
    await this.db.tenant(async (tx) => {
      const survey = await this.surveys.requireInTx(tx, projectId, true);
      const before = await this.requirePowerSourceInTx(tx, survey.id, sourceId);

      // Transformers that plugged in here stay, with no power source.
      await tx
        .update(siteTransformers)
        .set({ powerSourceId: null })
        .where(eq(siteTransformers.powerSourceId, sourceId));
      await tx.delete(sitePowerSources).where(eq(sitePowerSources.id, sourceId));
      await this.audit.record(tx, {
        action: 'site_survey.power_source_removed',
        targetType: 'site_power_source',
        targetId: sourceId,
        projectId,
        before: pick(before, POWER_FIELDS),
      });
      await this.surveys.touchInTx(tx, survey);
    });
  }

  /** A power source on this survey. Throws 404 `power_source_not_found`. */
  async requirePowerSourceInTx(tx: Tx, surveyId: string, id: string): Promise<PowerSourceRow> {
    const [row] = await tx
      .select()
      .from(sitePowerSources)
      .where(and(eq(sitePowerSources.id, id), eq(sitePowerSources.surveyId, surveyId)));

    if (!row) {
      throw AppError.notFound('power_source');
    }

    return row;
  }

  private async requireArea(tx: Tx, surveyId: string, id: string): Promise<SurveyAreaRow> {
    const [row] = await tx
      .select()
      .from(siteSurveyAreas)
      .where(and(eq(siteSurveyAreas.id, id), eq(siteSurveyAreas.surveyId, surveyId)));

    if (!row) {
      throw AppError.notFound('area');
    }

    return row;
  }

  /** A photo must be a file of the same project. */
  private async checkPhoto(
    tx: Tx,
    projectId: string,
    mediaId: string | null | undefined,
  ): Promise<void> {
    if (mediaId) {
      await this.media.requireInTx(tx, projectId, mediaId);
    }
  }
}

/**
 * The listed fields that are set on `source`. With `forUpdate`, a null on a field that cannot be
 * cleared is left out, so it stays unchanged.
 */
function pick(source: object, fields: string[], forUpdate = false): Record<string, unknown> {
  const values: Record<string, unknown> = {};

  for (const field of fields) {
    const value = (source as Record<string, unknown>)[field];

    if (value === undefined || (forUpdate && value === null && REQUIRED.has(field))) {
      continue;
    }

    values[field] = value;
  }

  return values;
}
