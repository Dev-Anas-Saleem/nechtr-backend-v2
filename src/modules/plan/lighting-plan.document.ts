import { Injectable } from '@nestjs/common';

import { AppError } from '../../common/errors/app-error.js';
import type { Tx } from '../../database/database.service.js';
import { CompaniesService } from '../companies/companies.service.js';
import { CompanySettingsService } from '../companies/company-settings.service.js';
import { CustomersService } from '../customers/customers.service.js';
import {
  DocumentTemplateFor,
  type DocumentTemplate,
  type RenderedPdf,
} from '../documents/document-template.js';
import type { DocumentRow } from '../documents/documents.service.js';
import { parseHexColor } from '../documents/pdf-writer.js';
import { PermanentJobError, type JobContext } from '../jobs/job-handler.js';
import { MediaService } from '../media/media.service.js';
import { ObjectStorage } from '../media/object-storage.js';
import { ProjectsService } from '../projects/projects.service.js';
import { ElectricalCheckService } from '../site/electrical-check.service.js';
import { SiteSurveysService } from '../site/site-surveys.service.js';
import { loadWiring } from '../site/wiring.reader.js';
import type { LightingPlanDto } from './lighting-plan.dto.js';
import { renderLightingPlan, type LightingPlanContent } from './lighting-plan.template.js';
import { LightingPlansService } from './lighting-plans.service.js';

/** Gathers what the installer plan PDF shows, from the plan, the survey and its check. */
@Injectable()
export class LightingPlanContentBuilder {
  constructor(
    private readonly plans: LightingPlansService,
    private readonly surveys: SiteSurveysService,
    private readonly electrical: ElectricalCheckService,
    private readonly projects: ProjectsService,
    private readonly customers: CustomersService,
    private readonly media: MediaService,
    private readonly companies: CompaniesService,
    private readonly settings: CompanySettingsService,
    private readonly storage: ObjectStorage,
  ) {}

  async build(tx: Tx, document: DocumentRow): Promise<LightingPlanContent> {
    if (!document.projectId) {
      throw new PermanentJobError('no_project', 'A lighting plan needs a project');
    }

    const project = await this.projects.requireInTx(tx, document.projectId);
    const plan = await this.plans.requireInTx(tx, project.id).catch((error: unknown) => {
      throw error instanceof AppError
        ? new PermanentJobError(error.code, 'The project has no lighting plan')
        : error;
    });
    const view = await this.plans.viewInTx(tx, plan);
    const survey = await this.surveys.findInTx(tx, project.id);
    const wiring = survey ? await loadWiring(tx, survey.id) : null;
    const check = survey ? await this.electrical.checkInTx(tx, survey) : null;
    const client = project.propertyId
      ? (await this.customers.clientSummaries(tx, [project.propertyId])).get(project.propertyId)
      : undefined;
    const company = await this.companies.getCurrent();
    const settings = await this.settings.getInTx(tx);
    const logo = settings.logoStorageKey ? await this.storage.get(settings.logoStorageKey) : null;
    // A missing or broken base image leaves the plan on white rather than failing the PDF.
    const image = view.base.mediaId
      ? await this.media
          .read(await this.media.requireInTx(tx, project.id, view.base.mediaId))
          .catch(() => null)
      : null;
    const numbered = numberFixtures(view);
    const runIndex = new Map(view.runs.map((run, index) => [run.id, index]));
    const zones = new Map(view.zones.map((zone) => [zone.id, zone.name]));
    const runs = new Map(view.runs.map((run) => [run.id, run]));
    const markerAt = new Map(view.markers.map((marker) => [marker.id, marker]));
    const fixtureAt = new Map(view.fixtures.map((fixture) => [fixture.id, fixture]));
    const notes = view.markers.filter((marker) => marker.kind === 'note');

    return {
      title: document.title,
      preparedOn: new Intl.DateTimeFormat('en-US', {
        dateStyle: 'long',
        timeZone: settings.timezone,
      }).format(new Date()),
      company: {
        name: company.name,
        contactPhone: settings.contactPhone,
        contactEmail: settings.contactEmail,
        accent: parseHexColor(company.branding.primaryColor),
        logo: logo ? { bytes: logo.body, contentType: logo.contentType } : undefined,
      },
      client: client
        ? { name: client.name, address: client.formattedAddress, phone: client.phone }
        : null,
      projectName: project.name,
      notes: view.notes,
      plan: {
        width: view.base.width,
        height: view.base.height,
        feetPerUnit: view.feetPerUnit,
        northDeg: view.northDeg,
        image: image ? { bytes: image.body, contentType: image.contentType } : undefined,
        zones: view.zones.map((zone) => ({
          name: zone.name,
          color: zone.color,
          points: zone.points,
        })),
        transformers: view.markers
          .filter((marker) => marker.kind === 'transformer')
          .map((marker) => ({ x: marker.x, y: marker.y, label: marker.label ?? 'Transformer' })),
        hubs: view.markers.filter((marker) => marker.kind === 'hub'),
        notes: notes.map((marker, index) => ({ x: marker.x, y: marker.y, number: index + 1 })),
        fixtures: numbered.map(({ fixture, number }) => ({
          x: fixture.x,
          y: fixture.y,
          number,
          aimDeg: fixture.aimDeg,
          run: fixture.runId !== null ? (runIndex.get(fixture.runId) ?? null) : null,
        })),
        runs: view.runs.flatMap((run) => {
          const start = run.transformerMarkerId ? markerAt.get(run.transformerMarkerId) : null;

          return start
            ? [
                {
                  label: run.label,
                  cableFt: run.cableFt ?? 0,
                  trunk: [{ x: start.x, y: start.y }, ...run.path],
                  legs: run.stops.map(
                    (stop): [{ x: number; y: number }, { x: number; y: number }] => [
                      stop.joint,
                      fixtureAt.get(stop.planFixtureId)!,
                    ],
                  ),
                },
              ]
            : [];
        }),
      },
      fixtureRows: numbered.map(({ fixture, number }) => ({
        planFixtureId: fixture.id,
        number,
        label: fixture.label,
        fixture: fixture.fixtureName,
        zone: fixture.zoneId ? (zones.get(fixture.zoneId) ?? null) : null,
        run: fixture.runId ? (runs.get(fixture.runId)?.label ?? null) : null,
        riseFt: fixture.riseFt,
        voltage: fixture.electrical?.voltage ?? null,
        voltageStatus: fixture.electrical?.status ?? null,
      })),
      runRows: view.runs.map((run) => {
        const result = check?.runs.find((r) => r.runId === run.wireRunId);

        return {
          label: run.label,
          transformer:
            wiring?.transformers.find((t) => t.id === run.transformerId)?.label ?? 'Transformer',
          cableFt: run.cableFt,
          gaugeAwg: run.gaugeAwg,
          tapV: run.tapV,
          fixtures: run.stops.length,
          lowestVoltage: run.inSync ? (result?.lowestVoltage ?? null) : null,
          inSync: run.inSync,
        };
      }),
      transformerRows: (wiring?.transformers ?? []).map((transformer) => {
        const result = check?.transformers.find((t) => t.transformerId === transformer.id);

        return {
          label: transformer.label,
          model: transformer.accessoryName,
          capacityW: transformer.capacityW,
          loadW: result?.loadW ?? null,
          loadPercent: result?.loadPercent ?? null,
        };
      }),
      noteRows: notes.map((marker, index) => ({
        number: index + 1,
        text: [marker.label, marker.notes].filter(Boolean).join(': ') || 'Note',
      })),
    };
  }
}

/**
 * Fixture numbers the crew reads off the plan: run by run from the transformer out, then the
 * unwired ones.
 */
function numberFixtures(
  view: LightingPlanDto,
): Array<{ fixture: LightingPlanDto['fixtures'][number]; number: number }> {
  const byId = new Map(view.fixtures.map((fixture) => [fixture.id, fixture]));
  const ordered = view.runs.flatMap((run) =>
    run.stops.map((stop) => byId.get(stop.planFixtureId)!),
  );
  const seen = new Set(ordered.map((fixture) => fixture.id));

  ordered.push(...view.fixtures.filter((fixture) => !seen.has(fixture.id)));

  return ordered.map((fixture, index) => ({ fixture, number: index + 1 }));
}

/** The installer plan PDF of a project's lighting plan. */
@Injectable()
@DocumentTemplateFor('lighting_plan')
export class LightingPlanDocument implements DocumentTemplate {
  constructor(private readonly content: LightingPlanContentBuilder) {}

  async render(ctx: JobContext, document: DocumentRow): Promise<RenderedPdf> {
    return renderLightingPlan(await ctx.tenant((tx) => this.content.build(tx, document)));
  }
}
