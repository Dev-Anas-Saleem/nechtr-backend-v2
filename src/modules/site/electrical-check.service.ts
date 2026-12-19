import { Injectable } from '@nestjs/common';
import { and, asc, eq, isNotNull, sql } from 'drizzle-orm';

import { RequestContext } from '../../common/request-context.js';
import { DatabaseService, type Tx } from '../../database/database.service.js';
import {
  accessories,
  fixtureBrands,
  sitePowerSources,
  siteWireRuns,
} from '../../database/schema/index.js';
import { AuditService } from '../audit/audit.service.js';
import { CompanySettingsService } from '../companies/company-settings.service.js';
import type { ApplySuggestionsDto, ElectricalCheckDto } from './electrical-check.dto.js';
import { checkElectrical, type ElectricalCheck, type TransformerModel } from './electrical.js';
import { SiteSurveysService, type SurveyRow } from './site-surveys.service.js';
import { loadWiring } from './wiring.reader.js';

/**
 * Runs the voltage-drop engine on a project's survey with the company's rules and the catalog's
 * transformers, and applies its suggestions when asked.
 */
@Injectable()
export class ElectricalCheckService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly context: RequestContext,
    private readonly surveys: SiteSurveysService,
    private readonly settings: CompanySettingsService,
  ) {}

  async check(projectId: string): Promise<ElectricalCheckDto> {
    return this.db.tenant(async (tx) =>
      this.checkInTx(tx, await this.surveys.requireInTx(tx, projectId)),
    );
  }

  /**
   * Sets each run's gauge and tap to what the check suggests, then checks again. Runs with no
   * suggestion are left as they are.
   */
  async apply(projectId: string, input: ApplySuggestionsDto): Promise<ElectricalCheckDto> {
    const actor = this.context.requireActor();

    return this.db.tenant(async (tx) => {
      const survey = await this.surveys.requireInTx(tx, projectId, true);
      const before = await this.checkInTx(tx, survey);
      const only = input.runIds ? new Set(input.runIds) : null;
      const changes = before.runs.filter((run) => run.suggestion && (!only || only.has(run.runId)));

      for (const run of changes) {
        await tx
          .update(siteWireRuns)
          .set({
            gaugeAwg: run.suggestion!.gaugeAwg as typeof siteWireRuns.$inferSelect.gaugeAwg,
            tapV: run.suggestion!.tapV,
            updatedAt: new Date(),
            updatedBy: actor.userId,
            version: sql`${siteWireRuns.version} + 1`,
          })
          .where(eq(siteWireRuns.id, run.runId));
        await this.audit.record(tx, {
          action: 'site_survey.wire_run_updated',
          targetType: 'site_wire_run',
          targetId: run.runId,
          projectId,
          before: { gaugeAwg: run.gaugeAwg, tapV: run.tapChosen ? run.tapV : null },
          after: { gaugeAwg: run.suggestion!.gaugeAwg, tapV: run.suggestion!.tapV },
          metadata: { reason: 'electrical_check', summary: run.suggestion!.summary },
        });
      }

      if (changes.length > 0) {
        await this.surveys.touchInTx(tx, survey);
      }

      return this.checkInTx(tx, survey);
    });
  }

  /** For this module and others: the check of a survey, inside the caller's transaction. */
  async checkInTx(tx: Tx, survey: SurveyRow): Promise<ElectricalCheck> {
    const settings = await this.settings.getInTx(tx);
    const wiring = await loadWiring(tx, survey.id);
    const powerSources = await tx
      .select()
      .from(sitePowerSources)
      .where(eq(sitePowerSources.surveyId, survey.id));

    return checkElectrical({
      transformers: wiring.transformers,
      runs: wiring.runs.map((run) => ({
        id: run.id,
        label: run.label,
        transformerId: run.transformerId,
        gaugeAwg: run.gaugeAwg,
        tapV: run.tapV,
        stops: run.fixtures.map((stop) => ({
          id: stop.id,
          label: stop.label,
          fixtureName: stop.fixtureName,
          wattage: stop.wattage,
          quantity: stop.quantity,
          distanceFt: stop.distanceFt,
          legFt: stop.legFt,
          minVoltage: stop.minVoltage,
          maxVoltage: stop.maxVoltage,
        })),
      })),
      powerSources,
      models: await this.transformerModels(tx),
      rules: {
        minFixtureVoltage: settings.minFixtureVoltage,
        maxFixtureVoltage: settings.maxFixtureVoltage,
        maxLoadPercent: settings.transformerMaxLoadPercent,
      },
    });
  }

  /** Active catalog transformers with a rating, smallest first. */
  private async transformerModels(tx: Tx): Promise<TransformerModel[]> {
    const rows = await tx
      .select({
        accessoryId: accessories.id,
        brandName: fixtureBrands.name,
        model: accessories.model,
        capacityW: accessories.capacityW,
      })
      .from(accessories)
      .innerJoin(fixtureBrands, eq(fixtureBrands.id, accessories.brandId))
      .where(
        and(
          eq(accessories.kind, 'transformer'),
          eq(accessories.active, true),
          isNotNull(accessories.capacityW),
        ),
      )
      .orderBy(asc(accessories.capacityW), asc(accessories.id));

    return rows.map((row) => ({
      accessoryId: row.accessoryId,
      name: `${row.brandName} ${row.model}`,
      capacityW: row.capacityW!,
    }));
  }
}
