import { HttpStatus, Injectable } from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';

import { AppError } from '../../common/errors/app-error.js';
import { newId } from '../../common/ids.js';
import { RequestContext } from '../../common/request-context.js';
import { DatabaseService, type Tx } from '../../database/database.service.js';
import {
  siteTransformers,
  siteWireRunFixtures,
  siteWireRuns,
} from '../../database/schema/index.js';
import { AuditService } from '../audit/audit.service.js';
import { AccessoriesService } from '../catalog/accessories.service.js';
import { CatalogService } from '../catalog/catalog.service.js';
import { SiteSurveysService, type SurveyRow } from './site-surveys.service.js';
import { SurveyItemsService } from './survey-items.service.js';
import type {
  CreateTransformerDto,
  CreateWireRunDto,
  TransformerDto,
  UpdateTransformerDto,
  UpdateWireRunDto,
  WireRunDto,
  WireRunFixtureInputDto,
} from './wiring.dto.js';
import {
  cableFt,
  loadWiring,
  toTransformerDto,
  toWireRunDto,
  type RunWithFixtures,
  type TransformerRow,
  type TransformerWithName,
} from './wiring.reader.js';

const DEFAULT_TAPS = [12, 13, 14, 15];

/**
 * Transformers and the wire runs from them to fixtures, on a project's site survey. What the
 * voltage-drop check works from. Every change is audited against the project.
 */
@Injectable()
export class WiringService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly context: RequestContext,
    private readonly surveys: SiteSurveysService,
    private readonly items: SurveyItemsService,
    private readonly catalog: CatalogService,
    private readonly accessories: AccessoriesService,
  ) {}

  async createTransformer(projectId: string, input: CreateTransformerDto): Promise<TransformerDto> {
    const { companyId } = this.context.requireTenant();
    const actor = this.context.requireActor();
    const id = input.id ?? newId();

    return this.db.tenant(async (tx) => {
      const survey = await this.surveys.requireInTx(tx, projectId, true);
      const specs = await this.transformerSpecs(tx, survey, input);
      const [created] = await tx
        .insert(siteTransformers)
        .values({
          id,
          companyId,
          surveyId: survey.id,
          label: input.label,
          accessoryId: input.accessoryId ?? null,
          capacityW: specs.capacityW,
          tapsV: specs.tapsV,
          powerSourceId: input.powerSourceId ?? null,
          location: input.location ?? null,
          notes: input.notes ?? null,
          createdBy: actor.userId,
          updatedBy: actor.userId,
        })
        .onConflictDoNothing({ target: siteTransformers.id })
        .returning();

      if (created) {
        await this.audit.record(tx, {
          action: 'site_survey.transformer_added',
          targetType: 'site_transformer',
          targetId: id,
          projectId,
          after: auditedTransformer(created),
        });
        await this.surveys.touchInTx(tx, survey);
      }

      return toTransformerDto(await this.requireTransformer(tx, survey.id, id));
    });
  }

  async updateTransformer(
    projectId: string,
    transformerId: string,
    input: UpdateTransformerDto,
  ): Promise<TransformerDto> {
    const actor = this.context.requireActor();

    return this.db.tenant(async (tx) => {
      const survey = await this.surveys.requireInTx(tx, projectId, true);
      const before = await this.requireTransformer(tx, survey.id, transformerId);

      if (before.version !== input.version) {
        throw AppError.versionConflict('transformer', toTransformerDto(before));
      }

      const accessoryChanged =
        input.accessoryId !== undefined && input.accessoryId !== before.accessoryId;
      const specs = await this.transformerSpecs(tx, survey, {
        accessoryId: input.accessoryId !== undefined ? input.accessoryId : before.accessoryId,
        // A new catalog model brings its own specs unless new ones are sent with it.
        capacityW: input.capacityW ?? (accessoryChanged ? undefined : before.capacityW),
        tapsV: input.tapsV ?? (accessoryChanged ? undefined : before.tapsV),
        powerSourceId: input.powerSourceId,
      });
      const [after] = await tx
        .update(siteTransformers)
        .set({
          ...(input.label ? { label: input.label } : {}),
          ...(input.accessoryId !== undefined ? { accessoryId: input.accessoryId } : {}),
          ...(input.powerSourceId !== undefined ? { powerSourceId: input.powerSourceId } : {}),
          ...(input.location !== undefined ? { location: input.location } : {}),
          ...(input.notes !== undefined ? { notes: input.notes } : {}),
          capacityW: specs.capacityW,
          tapsV: specs.tapsV,
          updatedAt: new Date(),
          updatedBy: actor.userId,
          version: sql`${siteTransformers.version} + 1`,
        })
        .where(eq(siteTransformers.id, transformerId))
        .returning();

      await this.audit.record(tx, {
        action: 'site_survey.transformer_updated',
        targetType: 'site_transformer',
        targetId: transformerId,
        projectId,
        before: auditedTransformer(before),
        after: auditedTransformer(after!),
      });
      await this.surveys.touchInTx(tx, survey);

      return toTransformerDto(await this.requireTransformer(tx, survey.id, transformerId));
    });
  }

  /** Refused while runs start at the transformer: move or remove them first. */
  async removeTransformer(projectId: string, transformerId: string): Promise<void> {
    await this.db.tenant(async (tx) => {
      const survey = await this.surveys.requireInTx(tx, projectId, true);
      const before = await this.requireTransformer(tx, survey.id, transformerId);
      const runs = await tx
        .select({ id: siteWireRuns.id })
        .from(siteWireRuns)
        .where(eq(siteWireRuns.transformerId, transformerId));

      if (runs.length > 0) {
        throw AppError.conflict(
          'transformer_has_runs',
          'Move or remove the wire runs on this transformer first',
          { runIds: runs.map((run) => run.id) },
        );
      }

      await tx.delete(siteTransformers).where(eq(siteTransformers.id, transformerId));
      await this.audit.record(tx, {
        action: 'site_survey.transformer_removed',
        targetType: 'site_transformer',
        targetId: transformerId,
        projectId,
        before: auditedTransformer(before),
      });
      await this.surveys.touchInTx(tx, survey);
    });
  }

  async createRun(projectId: string, input: CreateWireRunDto): Promise<WireRunDto> {
    const { companyId } = this.context.requireTenant();
    const actor = this.context.requireActor();
    const id = input.id ?? newId();

    return this.db.tenant(async (tx) => {
      const survey = await this.surveys.requireInTx(tx, projectId, true);
      const transformer = await this.requireTransformer(tx, survey.id, input.transformerId);

      assertTap(input.tapV ?? null, transformer);
      await this.checkFixtures(tx, input.fixtures ?? []);

      const [created] = await tx
        .insert(siteWireRuns)
        .values({
          id,
          companyId,
          surveyId: survey.id,
          transformerId: transformer.id,
          label: input.label,
          gaugeAwg: input.gaugeAwg ?? 12,
          tapV: input.tapV ?? null,
          notes: input.notes ?? null,
          createdBy: actor.userId,
          updatedBy: actor.userId,
        })
        .onConflictDoNothing({ target: siteWireRuns.id })
        .returning();

      if (!created) {
        return toWireRunDto(await this.requireRun(tx, survey.id, id));
      }

      await this.replaceFixtures(tx, id, input.fixtures ?? []);

      const run = await this.requireRun(tx, survey.id, id);

      await this.audit.record(tx, {
        action: 'site_survey.wire_run_added',
        targetType: 'site_wire_run',
        targetId: id,
        projectId,
        after: auditedRun(run),
      });
      await this.surveys.touchInTx(tx, survey);

      return toWireRunDto(run);
    });
  }

  async updateRun(projectId: string, runId: string, input: UpdateWireRunDto): Promise<WireRunDto> {
    const actor = this.context.requireActor();

    return this.db.tenant(async (tx) => {
      const survey = await this.surveys.requireInTx(tx, projectId, true);
      const before = await this.requireRun(tx, survey.id, runId);

      if (before.version !== input.version) {
        throw AppError.versionConflict('wire run', toWireRunDto(before));
      }

      const transformer = await this.requireTransformer(
        tx,
        survey.id,
        input.transformerId ?? before.transformerId,
      );

      assertTap(input.tapV !== undefined ? input.tapV : before.tapV, transformer);

      if (input.fixtures) {
        await this.checkFixtures(tx, input.fixtures);
        await this.replaceFixtures(tx, runId, input.fixtures);
      }

      await tx
        .update(siteWireRuns)
        .set({
          ...(input.label ? { label: input.label } : {}),
          ...(input.gaugeAwg ? { gaugeAwg: input.gaugeAwg } : {}),
          ...(input.tapV !== undefined ? { tapV: input.tapV } : {}),
          ...(input.notes !== undefined ? { notes: input.notes } : {}),
          transformerId: transformer.id,
          updatedAt: new Date(),
          updatedBy: actor.userId,
          version: sql`${siteWireRuns.version} + 1`,
        })
        .where(eq(siteWireRuns.id, runId));

      const after = await this.requireRun(tx, survey.id, runId);

      await this.audit.record(tx, {
        action: 'site_survey.wire_run_updated',
        targetType: 'site_wire_run',
        targetId: runId,
        projectId,
        before: auditedRun(before),
        after: auditedRun(after),
      });
      await this.surveys.touchInTx(tx, survey);

      return toWireRunDto(after);
    });
  }

  async removeRun(projectId: string, runId: string): Promise<void> {
    await this.db.tenant(async (tx) => {
      const survey = await this.surveys.requireInTx(tx, projectId, true);
      const before = await this.requireRun(tx, survey.id, runId);

      await tx.delete(siteWireRuns).where(eq(siteWireRuns.id, runId));
      await this.audit.record(tx, {
        action: 'site_survey.wire_run_removed',
        targetType: 'site_wire_run',
        targetId: runId,
        projectId,
        before: auditedRun(before),
      });
      await this.surveys.touchInTx(tx, survey);
    });
  }

  /**
   * Capacity and taps for a transformer: what was sent, else the catalog model's, else the
   * defaults for taps. Also checks the power source is on this survey.
   */
  private async transformerSpecs(
    tx: Tx,
    survey: SurveyRow,
    input: Pick<CreateTransformerDto, 'accessoryId' | 'capacityW' | 'tapsV' | 'powerSourceId'>,
  ): Promise<{ capacityW: number; tapsV: number[] }> {
    if (input.powerSourceId) {
      await this.items.requirePowerSourceInTx(tx, survey.id, input.powerSourceId);
    }

    let catalogCapacity: number | null = null;
    let catalogTaps: number[] | null = null;

    if (input.accessoryId) {
      const found = await this.accessories.requireActiveInTx(tx, [input.accessoryId]);
      const accessory = found.get(input.accessoryId)!;

      if (accessory.kind !== 'transformer') {
        throw unprocessable('accessoryId', 'not_a_transformer', 'Choose a transformer');
      }

      catalogCapacity = accessory.capacityW;
      catalogTaps = accessory.tapsV;
    }

    const capacityW = input.capacityW ?? catalogCapacity;

    if (!capacityW) {
      throw unprocessable(
        'capacityW',
        'capacity_required',
        'Send capacityW, or choose a catalog transformer that has one',
      );
    }

    return {
      capacityW,
      tapsV: [...new Set(input.tapsV ?? catalogTaps ?? DEFAULT_TAPS)].sort((a, b) => a - b),
    };
  }

  private async checkFixtures(tx: Tx, stops: WireRunFixtureInputDto[]): Promise<void> {
    await this.catalog.requireActiveFixtures(
      tx,
      stops.map((stop) => stop.fixtureId),
    );
  }

  private async replaceFixtures(
    tx: Tx,
    runId: string,
    stops: WireRunFixtureInputDto[],
  ): Promise<void> {
    const { companyId } = this.context.requireTenant();

    await tx.delete(siteWireRunFixtures).where(eq(siteWireRunFixtures.runId, runId));

    if (stops.length === 0) {
      return;
    }

    await tx.insert(siteWireRunFixtures).values(
      stops.map((stop, position) => ({
        id: newId(),
        companyId,
        runId,
        position,
        fixtureId: stop.fixtureId,
        quantity: stop.quantity ?? 1,
        distanceFt: stop.distanceFt,
        legFt: stop.legFt ?? 0,
        label: stop.label ?? null,
      })),
    );
  }

  private async requireTransformer(
    tx: Tx,
    surveyId: string,
    id: string,
  ): Promise<TransformerWithName> {
    const found = (await loadWiring(tx, surveyId)).transformers.find((row) => row.id === id);

    if (!found) {
      throw AppError.notFound('transformer');
    }

    return found;
  }

  private async requireRun(tx: Tx, surveyId: string, id: string): Promise<RunWithFixtures> {
    const found = (await loadWiring(tx, surveyId)).runs.find((row) => row.id === id);

    if (!found) {
      throw AppError.notFound('wire_run');
    }

    return found;
  }
}

function assertTap(tapV: number | null, transformer: TransformerRow): void {
  if (tapV !== null && !transformer.tapsV.includes(tapV)) {
    throw unprocessable(
      'tapV',
      'tap_not_on_transformer',
      `This transformer's taps are ${transformer.tapsV.join(', ')} V`,
    );
  }
}

function unprocessable(field: string, code: string, message: string): AppError {
  return new AppError(HttpStatus.UNPROCESSABLE_ENTITY, code, message, {
    errors: [{ field, messages: [message] }],
  });
}

function auditedTransformer(row: TransformerRow): Record<string, unknown> {
  return {
    label: row.label,
    accessoryId: row.accessoryId,
    capacityW: row.capacityW,
    tapsV: row.tapsV,
    powerSourceId: row.powerSourceId,
    location: row.location,
    notes: row.notes,
  };
}

function auditedRun(run: RunWithFixtures): Record<string, unknown> {
  return {
    label: run.label,
    transformerId: run.transformerId,
    gaugeAwg: run.gaugeAwg,
    tapV: run.tapV,
    fixtures: run.fixtures.length,
    cableFt: cableFt(run),
    notes: run.notes,
  };
}
