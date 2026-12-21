import { HttpStatus, Injectable } from '@nestjs/common';
import { and, asc, between, desc, eq, inArray, or, sql } from 'drizzle-orm';

import { AppError } from '../../common/errors/app-error.js';
import { newId } from '../../common/ids.js';
import { RequestContext } from '../../common/request-context.js';
import { DatabaseService, type Tx } from '../../database/database.service.js';
import {
  installedAssets,
  serviceAgreements,
  serviceVisitItems,
  serviceVisits,
  warrantyClaims,
  type AssetKind,
  type AssetSettings,
} from '../../database/schema/index.js';
import { AuditService } from '../audit/audit.service.js';
import { AccessoriesService } from '../catalog/accessories.service.js';
import { CatalogService } from '../catalog/catalog.service.js';
import {
  CompanySettingsService,
  type EffectiveSettings,
} from '../companies/company-settings.service.js';
import { CustomersService } from '../customers/customers.service.js';
import { PropertiesService } from '../customers/properties.service.js';
import { HandoversService } from '../handovers/handovers.service.js';
import { InstallJobsService } from '../installs/install-jobs.service.js';
import { ProjectsService } from '../projects/projects.service.js';
import { SiteSurveysService } from '../site/site-surveys.service.js';
import type {
  AssetDetailDto,
  AssetDto,
  AssetQueryDto,
  AssetRegisterBuildDto,
  AssetSettingsDto,
  ClaimReplacementDto,
  CreateAssetDto,
  ExpiringWarrantiesQueryDto,
  ExpiringWarrantyDto,
  RemoveAssetDto,
  ReplaceAssetDto,
  UpdateAssetDto,
} from './assets.dto.js';
import { addDays, dateIn, todayIn, warrantyEndsOn, warrantyState } from './care-dates.js';
import { ServiceVisitsService } from './service-visits.service.js';
import { toClaimDto } from './warranty-claim.mapper.js';

export type AssetRow = typeof installedAssets.$inferSelect;

/** An asset as the API shows it, as a plain object (spread into the detail and list views). */
export type AssetFields = { [K in keyof AssetDto]: AssetDto[K] };

const MAX_LIST = 1000;

/** What the register needs to date warranties and say how they stand. */
interface Clock {
  today: string;
  soonDays: number;
  laborWarrantyMonths: number;
}

/**
 * The installed asset register: every fixture, transformer and controller at a client's
 * property, with its warranties. Built from the as-built plan and the survey's transformers when
 * the client signs off the handover (and again on request, which adds only what is missing),
 * then kept up as things are replaced, removed or added on service visits.
 */
@Injectable()
export class AssetsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly context: RequestContext,
    private readonly projects: ProjectsService,
    private readonly properties: PropertiesService,
    private readonly customers: CustomersService,
    private readonly settings: CompanySettingsService,
    private readonly catalog: CatalogService,
    private readonly accessories: AccessoriesService,
    private readonly handovers: HandoversService,
    private readonly installs: InstallJobsService,
    private readonly site: SiteSurveysService,
    private readonly visits: ServiceVisitsService,
  ) {}

  // ---- Building the register ----

  async buildFromHandover(projectId: string): Promise<AssetRegisterBuildDto> {
    return this.db.tenant(async (tx) => {
      const built = await this.buildFromHandoverInTx(tx, projectId);
      const clock = await this.clockInTx(tx);

      return {
        added: built.added,
        existing: built.existing,
        assets: (await this.projectRows(tx, projectId)).map((row) => toAssetDto(row, clock)),
      };
    });
  }

  /**
   * Adds the project's installed lighting to the property's register: each fixture on the
   * as-built plan (with how it was aimed) and each transformer on the survey. Warranties count
   * from the day the install was completed. Safe to run again: only what is missing is added.
   */
  async buildFromHandoverInTx(
    tx: Tx,
    projectId: string,
  ): Promise<{ added: number; existing: number }> {
    const { companyId } = this.context.requireTenant();
    const userId = this.context.actor?.userId ?? null;
    const project = await this.projects.requireInTx(tx, projectId);
    const handover = await this.handovers.findForProjectInTx(tx, projectId);

    if (!handover || handover.status !== 'completed') {
      throw AppError.conflict(
        'handover_not_completed',
        'The register is built once the client signs off the handover',
      );
    }

    if (!project.propertyId) {
      throw AppError.conflict('property_required', 'Give the project a client property first');
    }

    const settings = await this.settings.getInTx(tx);
    const job = await this.installs.requireInTx(tx, handover.installJobId);
    const installedOn = dateIn(settings.timezone, job.completedAt ?? handover.completedAt!);
    const laborEndsOn = warrantyEndsOn(installedOn, settings.laborWarrantyMonths);
    const fixtures = await this.handovers.fixturesInTx(tx, handover);
    const catalog = await this.catalog.findFixtures(
      tx,
      fixtures.map((fixture) => fixture.fixtureId),
    );
    const transformers = await this.site.transformersInTx(tx, projectId);
    const parts = await this.accessories.findInTx(
      tx,
      transformers.map((row) => row.accessoryId).filter((value) => value !== null),
    );
    const base = {
      companyId,
      propertyId: project.propertyId,
      projectId,
      installedOn,
      laborWarrantyEndsOn: laborEndsOn,
      createdBy: userId,
      updatedBy: userId,
    };
    const rows = [
      ...fixtures.map((fixture) => {
        const months = catalog.get(fixture.fixtureId)?.warrantyMonths ?? null;

        return {
          ...base,
          id: newId(),
          kind: 'fixture' as const,
          fixtureId: fixture.fixtureId,
          name: fixture.fixtureName,
          label: fixture.label,
          sourceId: fixture.planFixtureId,
          productWarrantyMonths: months,
          productWarrantyEndsOn: warrantyEndsOn(installedOn, months),
          settings: fixture.aiming ? settingsOf(fixture.aiming) : {},
        };
      }),
      ...transformers.map((transformer) => {
        const part = transformer.accessoryId ? parts.get(transformer.accessoryId) : undefined;
        const months = part?.warrantyMonths ?? null;

        return {
          ...base,
          id: newId(),
          kind: 'transformer' as const,
          accessoryId: transformer.accessoryId,
          name: part ? `${part.brandName} ${part.name}` : `${transformer.capacityW} W transformer`,
          label: [transformer.label, transformer.location].filter(Boolean).join(', ') || null,
          sourceId: transformer.id,
          productWarrantyMonths: months,
          productWarrantyEndsOn: warrantyEndsOn(installedOn, months),
          settings: {},
        };
      }),
    ];
    const inserted =
      rows.length > 0
        ? await tx.insert(installedAssets).values(rows).onConflictDoNothing().returning()
        : [];

    if (inserted.length > 0) {
      await this.audit.record(tx, {
        action: 'asset_register.built',
        targetType: 'project',
        targetId: projectId,
        projectId,
        metadata: {
          propertyId: project.propertyId,
          handoverId: handover.id,
          added: inserted.length,
          fixtures: inserted.filter((row) => row.kind === 'fixture').length,
          transformers: inserted.filter((row) => row.kind === 'transformer').length,
          installedOn,
        },
      });
    }

    return { added: inserted.length, existing: rows.length - inserted.length };
  }

  // ---- Writing ----

  /** Adds an asset by hand: one put in later, or a system that was there before. */
  async create(propertyId: string, input: CreateAssetDto): Promise<AssetDto> {
    return this.db.tenant(async (tx) => {
      const row = await this.createInTx(tx, propertyId, input);

      return toAssetDto(row, await this.clockInTx(tx));
    });
  }

  /** Adds an asset in the caller's transaction (a controller linked for remote control, too). */
  async createInTx(tx: Tx, propertyId: string, input: CreateAssetDto): Promise<AssetRow> {
    const id = input.id ?? newId();
    const clock = await this.clockInTx(tx);
    const [replay] = await tx.select().from(installedAssets).where(eq(installedAssets.id, id));

    if (replay) {
      if (replay.propertyId !== propertyId) {
        throw AppError.conflict('id_conflict', 'This id is already used. Generate a new one.');
      }

      return replay;
    }

    await this.properties.requireInTx(tx, propertyId);

    if (input.projectId) {
      const project = await this.projects.requireInTx(tx, input.projectId);

      if (project.propertyId !== propertyId) {
        throw AppError.conflict('project_wrong_property', 'That project is for another property');
      }
    }

    const visit = input.visitId
      ? await this.visits.requireWorkableInTx(tx, input.visitId, propertyId)
      : null;
    const item = await this.catalogItemInTx(tx, input.kind, input);
    const installedOn = input.installedOn ?? clock.today;
    const months =
      input.productWarrantyMonths !== undefined ? input.productWarrantyMonths : item.warrantyMonths;
    const userId = this.context.requireActor().userId;
    const [created] = await tx
      .insert(installedAssets)
      .values({
        id,
        companyId: this.context.requireTenant().companyId,
        propertyId,
        projectId: input.projectId ?? visit?.projectId ?? null,
        kind: input.kind,
        fixtureId: input.fixtureId ?? null,
        accessoryId: input.accessoryId ?? null,
        name: item.name,
        label: input.label ?? null,
        serialNumber: input.serialNumber ?? null,
        installedOn,
        productWarrantyMonths: months,
        productWarrantyEndsOn: warrantyEndsOn(installedOn, months),
        laborWarrantyEndsOn:
          input.laborWarranty === false
            ? null
            : warrantyEndsOn(installedOn, clock.laborWarrantyMonths),
        settings: input.settings ? mergeSettings({}, input.settings) : {},
        notes: input.notes ?? null,
        createdBy: userId,
        updatedBy: userId,
      })
      .returning();

    if (visit) {
      await this.visits.logItemInTx(tx, visit, {
        assetId: id,
        action: 'added',
        notes: input.notes ?? null,
      });
    }

    await this.audit.record(tx, {
      action: 'asset.created',
      targetType: 'asset',
      targetId: id,
      projectId: created!.projectId,
      after: pickAudited(created!),
      metadata: { propertyId, visitId: visit?.id ?? null },
    });

    return created!;
  }

  async update(id: string, input: UpdateAssetDto): Promise<AssetDto> {
    return this.db.tenant(async (tx) => {
      const clock = await this.clockInTx(tx);
      const before = await this.requireInTx(tx, id, true);

      if (before.version !== input.version) {
        throw AppError.versionConflict('asset', toAssetDto(before, clock));
      }

      const [after] = await tx
        .update(installedAssets)
        .set({
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.label !== undefined ? { label: input.label } : {}),
          ...(input.serialNumber !== undefined ? { serialNumber: input.serialNumber } : {}),
          ...(input.productWarrantyEndsOn !== undefined
            ? { productWarrantyEndsOn: input.productWarrantyEndsOn }
            : {}),
          ...(input.laborWarrantyEndsOn !== undefined
            ? { laborWarrantyEndsOn: input.laborWarrantyEndsOn }
            : {}),
          ...(input.settings !== undefined
            ? { settings: mergeSettings(before.settings, input.settings) }
            : {}),
          ...(input.notes !== undefined ? { notes: input.notes } : {}),
          ...this.touched(),
        })
        .where(eq(installedAssets.id, id))
        .returning();

      await this.audit.record(tx, {
        action: 'asset.updated',
        targetType: 'asset',
        targetId: id,
        projectId: before.projectId,
        before: pickAudited(before),
        after: pickAudited(after!),
      });

      return toAssetDto(after!, clock);
    });
  }

  async replace(id: string, input: ReplaceAssetDto): Promise<AssetDto> {
    return this.db.tenant(async (tx) => {
      const clock = await this.clockInTx(tx);
      const before = await this.requireInTx(tx, id, true);
      const replacement = await this.replaceInTx(tx, before, input, clock);

      return toAssetDto(replacement, clock);
    });
  }

  /**
   * Swaps an active asset for a new one in the same place: the old one is marked replaced and
   * points at the new one, which keeps its label and settings and gets fresh warranties.
   * Repeating with the same new id returns the same replacement.
   */
  async replaceInTx(
    tx: Tx,
    before: AssetRow,
    input: ClaimReplacementDto & { reason: string; visitId?: string },
    clock?: Clock,
  ): Promise<AssetRow> {
    const now = clock ?? (await this.clockInTx(tx));

    if (before.status === 'replaced' && input.id && before.replacedById === input.id) {
      return this.requireInTx(tx, input.id);
    }

    if (before.status !== 'active') {
      throw AppError.conflict('asset_not_active', `This asset was already ${before.status}`);
    }

    const visit = input.visitId
      ? await this.visits.requireWorkableInTx(tx, input.visitId, before.propertyId)
      : null;
    const fixtureId = input.fixtureId ?? (input.accessoryId ? null : before.fixtureId);
    const accessoryId = input.accessoryId ?? (input.fixtureId ? null : before.accessoryId);
    const item = await this.catalogItemInTx(tx, before.kind, {
      fixtureId: fixtureId ?? undefined,
      accessoryId: accessoryId ?? undefined,
      name: input.name ?? before.name,
    });
    const months =
      fixtureId === before.fixtureId && accessoryId === before.accessoryId && !item.fromCatalog
        ? before.productWarrantyMonths
        : item.warrantyMonths;
    const replacedOn = input.replacedOn ?? now.today;
    const userId = this.context.requireActor().userId;
    const newAssetId = input.id ?? newId();
    const [created] = await tx
      .insert(installedAssets)
      .values({
        id: newAssetId,
        companyId: before.companyId,
        propertyId: before.propertyId,
        projectId: before.projectId,
        kind: before.kind,
        fixtureId,
        accessoryId,
        name: input.name ?? item.name,
        label: before.label,
        serialNumber: input.serialNumber ?? null,
        installedOn: replacedOn,
        productWarrantyMonths: months,
        productWarrantyEndsOn: warrantyEndsOn(replacedOn, months),
        laborWarrantyEndsOn:
          input.laborWarranty === false
            ? before.laborWarrantyEndsOn
            : warrantyEndsOn(replacedOn, now.laborWarrantyMonths),
        settings: before.settings,
        createdBy: userId,
        updatedBy: userId,
      })
      .onConflictDoNothing()
      .returning();

    if (!created) {
      throw AppError.conflict('id_conflict', 'This id is already used. Generate a new one.');
    }

    const [after] = await tx
      .update(installedAssets)
      .set({
        status: 'replaced',
        replacedById: newAssetId,
        endedOn: replacedOn,
        endReason: input.reason,
        ...this.touched(),
      })
      .where(eq(installedAssets.id, before.id))
      .returning();

    if (visit) {
      await this.visits.logItemInTx(tx, visit, {
        assetId: before.id,
        action: 'replaced',
        notes: input.reason,
      });
    }

    await this.audit.record(tx, {
      action: 'asset.replaced',
      targetType: 'asset',
      targetId: before.id,
      projectId: before.projectId,
      before: pickAudited(before),
      after: pickAudited(after!),
      metadata: { replacementId: newAssetId, visitId: visit?.id ?? null, name: created.name },
    });

    return created;
  }

  async remove(id: string, input: RemoveAssetDto): Promise<AssetDto> {
    return this.db.tenant(async (tx) => {
      const clock = await this.clockInTx(tx);
      const before = await this.requireInTx(tx, id, true);

      if (before.status !== 'active') {
        throw AppError.conflict('asset_not_active', `This asset was already ${before.status}`);
      }

      const visit = input.visitId
        ? await this.visits.requireWorkableInTx(tx, input.visitId, before.propertyId)
        : null;
      const [after] = await tx
        .update(installedAssets)
        .set({
          status: 'removed',
          endedOn: input.removedOn ?? clock.today,
          endReason: input.reason,
          ...this.touched(),
        })
        .where(eq(installedAssets.id, id))
        .returning();

      if (visit) {
        await this.visits.logItemInTx(tx, visit, {
          assetId: id,
          action: 'removed',
          notes: input.reason,
        });
      }

      await this.audit.record(tx, {
        action: 'asset.removed',
        targetType: 'asset',
        targetId: id,
        projectId: before.projectId,
        before: pickAudited(before),
        after: pickAudited(after!),
        metadata: { visitId: visit?.id ?? null },
      });

      return toAssetDto(after!, clock);
    });
  }

  // ---- Reading ----

  async listForProperty(propertyId: string, query: AssetQueryDto): Promise<AssetDto[]> {
    return this.db.tenant(async (tx) => {
      await this.properties.requireInTx(tx, propertyId);

      const status = query.status ?? 'active';
      const clock = await this.clockInTx(tx);
      const rows = await tx
        .select()
        .from(installedAssets)
        .where(
          and(
            eq(installedAssets.propertyId, propertyId),
            status === 'all' ? undefined : eq(installedAssets.status, status),
          ),
        )
        .orderBy(asc(installedAssets.kind), asc(installedAssets.createdAt), asc(installedAssets.id))
        .limit(MAX_LIST);

      return rows.map((row) => toAssetDto(row, clock));
    });
  }

  async listForProject(projectId: string): Promise<AssetDto[]> {
    return this.db.tenant(async (tx) => {
      await this.projects.requireInTx(tx, projectId);

      const clock = await this.clockInTx(tx);

      return (await this.projectRows(tx, projectId)).map((row) => toAssetDto(row, clock));
    });
  }

  /** An asset with its warranty claims and what service visits did to it. */
  async get(id: string): Promise<AssetDetailDto> {
    return this.db.tenant(async (tx) => {
      const row = await this.requireInTx(tx, id);
      const clock = await this.clockInTx(tx);
      const claims = await tx
        .select()
        .from(warrantyClaims)
        .where(eq(warrantyClaims.assetId, id))
        .orderBy(desc(warrantyClaims.createdAt));
      const history = await tx
        .select({ item: serviceVisitItems, title: serviceVisits.title })
        .from(serviceVisitItems)
        .innerJoin(serviceVisits, eq(serviceVisits.id, serviceVisitItems.visitId))
        .where(eq(serviceVisitItems.assetId, id))
        .orderBy(desc(serviceVisitItems.createdAt));

      return {
        ...toAssetDto(row, clock),
        claims: claims.map((claim) => toClaimDto(claim, row.name)),
        history: history.map(({ item, title }) => ({
          visitId: item.visitId,
          visitTitle: title,
          action: item.action,
          notes: item.notes,
          at: item.createdAt,
        })),
      };
    });
  }

  /**
   * Active assets whose product or workmanship warranty ends within the window, soonest first,
   * with the client and whether the property is on a service plan (the office's call list).
   */
  async expiring(query: ExpiringWarrantiesQueryDto): Promise<ExpiringWarrantyDto[]> {
    return this.db.tenant(async (tx) => {
      const clock = await this.clockInTx(tx);
      const until = addDays(clock.today, query.withinDays ?? 60);
      const rows = await tx
        .select()
        .from(installedAssets)
        .where(
          and(
            eq(installedAssets.status, 'active'),
            or(
              between(installedAssets.productWarrantyEndsOn, clock.today, until),
              between(installedAssets.laborWarrantyEndsOn, clock.today, until),
            ),
          ),
        )
        .orderBy(
          sql`LEAST(
            COALESCE(${installedAssets.productWarrantyEndsOn}, 'infinity'::date),
            COALESCE(${installedAssets.laborWarrantyEndsOn}, 'infinity'::date)
          )`,
          asc(installedAssets.id),
        )
        .limit(MAX_LIST);
      const propertyIds = [...new Set(rows.map((row) => row.propertyId))];
      const clients = await this.customers.clientSummaries(tx, propertyIds);
      const covered = new Set(
        propertyIds.length
          ? (
              await tx
                .select({ propertyId: serviceAgreements.propertyId })
                .from(serviceAgreements)
                .where(
                  and(
                    eq(serviceAgreements.status, 'active'),
                    inArray(serviceAgreements.propertyId, propertyIds),
                  ),
                )
            ).map((row) => row.propertyId)
          : [],
      );

      return rows.map((row) => ({
        ...toAssetDto(row, clock),
        clientName: clients.get(row.propertyId)?.name ?? null,
        onServicePlan: covered.has(row.propertyId),
      }));
    });
  }

  async requireInTx(tx: Tx, id: string, forUpdate = false): Promise<AssetRow> {
    const query = tx.select().from(installedAssets).where(eq(installedAssets.id, id));
    const [row] = forUpdate ? await query.for('update') : await query;

    if (!row) {
      throw AppError.notFound('asset');
    }

    return row;
  }

  /** Today in the company's time zone, and the windows for warranty states. */
  async clockInTx(tx: Tx): Promise<Clock> {
    return clockOf(await this.settings.getInTx(tx));
  }

  // ---- Internals ----

  private async projectRows(tx: Tx, projectId: string): Promise<AssetRow[]> {
    return tx
      .select()
      .from(installedAssets)
      .where(eq(installedAssets.projectId, projectId))
      .orderBy(asc(installedAssets.kind), asc(installedAssets.createdAt), asc(installedAssets.id))
      .limit(MAX_LIST);
  }

  /** The name and warranty of what is being recorded, from the catalog when it is in it. */
  private async catalogItemInTx(
    tx: Tx,
    kind: AssetKind,
    input: { fixtureId?: string; accessoryId?: string; name?: string },
  ): Promise<{ name: string; warrantyMonths: number | null; fromCatalog: boolean }> {
    if (input.fixtureId) {
      if (kind !== 'fixture') {
        throw invalid('fixture_for_kind', 'A catalog fixture can only be an asset of kind fixture');
      }

      const fixture = (await this.catalog.findFixtures(tx, [input.fixtureId])).get(input.fixtureId);

      if (!fixture) {
        throw AppError.notFound('fixture');
      }

      return {
        name: input.name ?? `${fixture.brandName} ${fixture.name}`,
        warrantyMonths: fixture.warrantyMonths,
        fromCatalog: true,
      };
    }

    if (input.accessoryId) {
      const part = (await this.accessories.findInTx(tx, [input.accessoryId])).get(
        input.accessoryId,
      );

      if (!part) {
        throw AppError.notFound('accessory');
      }

      return {
        name: input.name ?? `${part.brandName} ${part.name}`,
        warrantyMonths: part.warrantyMonths,
        fromCatalog: true,
      };
    }

    if (!input.name) {
      throw invalid('name_required', 'Name the asset, or pick it from the catalog');
    }

    return { name: input.name, warrantyMonths: null, fromCatalog: false };
  }

  private touched() {
    return {
      updatedAt: new Date(),
      updatedBy: this.context.actor?.userId ?? null,
      version: sql`${installedAssets.version} + 1`,
    };
  }
}

export function clockOf(settings: EffectiveSettings): Clock {
  return {
    today: todayIn(settings.timezone),
    soonDays: settings.careReminderDays,
    laborWarrantyMonths: settings.laborWarrantyMonths,
  };
}

export function toAssetDto(row: AssetRow, clock: Pick<Clock, 'today' | 'soonDays'>): AssetFields {
  const warranty = (endsOn: string | null) => ({
    ...warrantyState(row.status === 'active' ? endsOn : null, clock.today, clock.soonDays),
    endsOn,
  });

  return {
    id: row.id,
    propertyId: row.propertyId,
    projectId: row.projectId,
    kind: row.kind,
    fixtureId: row.fixtureId,
    accessoryId: row.accessoryId,
    name: row.name,
    label: row.label,
    serialNumber: row.serialNumber,
    status: row.status,
    installedOn: row.installedOn,
    productWarranty: warranty(row.productWarrantyEndsOn),
    laborWarranty: warranty(row.laborWarrantyEndsOn),
    settings: row.settings,
    replacedById: row.replacedById,
    endedOn: row.endedOn,
    endReason: row.endReason,
    notes: row.notes,
    createdAt: row.createdAt,
    version: row.version,
  };
}

/** Fields given replace the old ones; fields left out keep their value. */
function mergeSettings(before: AssetSettings, input: AssetSettingsDto): AssetSettings {
  const merged: AssetSettings = { ...before };

  for (const key of ['aimDeg', 'beamDeg', 'brightnessPct', 'colorTempK'] as const) {
    if (input[key] !== undefined) {
      merged[key] = input[key];
    }
  }

  if (input.lamp !== undefined) {
    merged.lamp = input.lamp;
  }

  return merged;
}

function settingsOf(aiming: {
  aimDeg: number | null;
  beamDeg: number | null;
  brightnessPct: number | null;
  lamp: string | null;
  colorTempK: number | null;
}): AssetSettings {
  return {
    aimDeg: aiming.aimDeg,
    beamDeg: aiming.beamDeg,
    brightnessPct: aiming.brightnessPct,
    lamp: aiming.lamp,
    colorTempK: aiming.colorTempK,
  };
}

function pickAudited(row: AssetRow): Record<string, unknown> {
  return {
    kind: row.kind,
    name: row.name,
    label: row.label,
    serialNumber: row.serialNumber,
    status: row.status,
    installedOn: row.installedOn,
    productWarrantyEndsOn: row.productWarrantyEndsOn,
    laborWarrantyEndsOn: row.laborWarrantyEndsOn,
    settings: row.settings,
    replacedById: row.replacedById,
    endedOn: row.endedOn,
    endReason: row.endReason,
    notes: row.notes,
  };
}

function invalid(code: string, message: string): AppError {
  return new AppError(HttpStatus.UNPROCESSABLE_ENTITY, code, message);
}
