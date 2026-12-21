import { HttpStatus, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, sql } from 'drizzle-orm';

import { AppError } from '../../common/errors/app-error.js';
import { newId } from '../../common/ids.js';
import { RequestContext } from '../../common/request-context.js';
import { DatabaseService, type Tx } from '../../database/database.service.js';
import { bomLines, boms, type BomLineSource } from '../../database/schema/index.js';
import { AuditService } from '../audit/audit.service.js';
import { AccessoriesService, type AccessoryWithBrand } from '../catalog/accessories.service.js';
import { CatalogService, type FixtureWithBrand } from '../catalog/catalog.service.js';
import { PlacementsService } from '../design/placements.service.js';
import { ProjectsService } from '../projects/projects.service.js';
import { SiteSurveysService } from '../site/site-surveys.service.js';
import { priceBom } from '../suppliers/pricing.js';
import type { SupplierQuoteDto } from '../suppliers/suppliers.dto.js';
import { SuppliersService } from '../suppliers/suppliers.service.js';
import type {
  BomDto,
  BomLineDto,
  BomSummaryDto,
  CreateBomDto,
  CreateBomLineDto,
  UpdateBomDto,
  UpdateBomLineDto,
} from './boms.dto.js';
import { BundleRulesService, toAccessoryRef, toFixtureLine } from './bundle-rules.service.js';
import { toFixtureRef } from './fixture-ref.js';

export type BomRow = typeof boms.$inferSelect;
export type BomLineRow = typeof bomLines.$inferSelect;

/** A line another service in this module adds (voice). */
export interface NewLine {
  fixtureId?: string;
  accessoryId?: string;
  quantity: number;
  source: BomLineSource;
  notes?: string | null;
}

const ITEM_ORDER: Record<string, number> = { fixture: 0, accessory: 1, custom: 2 };
const SOURCE_ORDER: Record<string, number> = {
  design: 0,
  voice: 1,
  manual: 2,
  survey: 3,
  bundle: 4,
};

/** Extra cable on top of the measured runs, for burial depth, loops at fixtures and waste. */
export const WIRE_SLACK_PERCENT = 10;

/** Accessory kinds the survey's wiring decides once a BOM has survey lines. */
const SURVEY_KINDS = new Set(['wire', 'transformer']);

/**
 * Bills of materials for a project. Fixture lines come from the design, a spoken list or by
 * hand; accessory lines from bundle rules are recomputed whenever the fixture lines change, and
 * cable and transformers can come from the site survey's wiring instead. Every change is audited
 * against the project.
 */
@Injectable()
export class BomsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly context: RequestContext,
    private readonly projects: ProjectsService,
    private readonly placements: PlacementsService,
    private readonly catalog: CatalogService,
    private readonly accessories: AccessoriesService,
    private readonly rules: BundleRulesService,
    private readonly suppliers: SuppliersService,
    private readonly surveys: SiteSurveysService,
  ) {}

  async list(projectId: string): Promise<BomSummaryDto[]> {
    const rows = await this.db.tenant(async (tx) => {
      await this.projects.requireInTx(tx, projectId);

      return tx
        .select()
        .from(boms)
        .where(eq(boms.projectId, projectId))
        .orderBy(desc(boms.createdAt), desc(boms.id));
    });

    return rows.map(toSummaryDto);
  }

  async get(projectId: string, bomId: string): Promise<BomDto> {
    return this.db.tenant(async (tx) => {
      const bom = await this.requireInTx(tx, projectId, bomId);

      return this.toDto(tx, bom);
    });
  }

  async create(projectId: string, input: CreateBomDto): Promise<BomDto> {
    const { companyId } = this.context.requireTenant();
    const actor = this.context.requireActor();
    const id = input.id ?? newId();

    return this.db.tenant(async (tx) => {
      await this.projects.requireInTx(tx, projectId);

      const [created] = await tx
        .insert(boms)
        .values({
          id,
          companyId,
          projectId,
          name: input.name ?? 'Parts list',
          notes: input.notes ?? null,
          createdBy: actor.userId,
          updatedBy: actor.userId,
        })
        .onConflictDoNothing({ target: boms.id })
        .returning();

      if (!created) {
        const [existing] = await tx
          .select()
          .from(boms)
          .where(and(eq(boms.id, id), eq(boms.projectId, projectId)));

        if (!existing) {
          throw AppError.conflict('id_conflict', 'This id is already used. Generate a new one.');
        }

        return this.toDto(tx, existing);
      }

      await this.audit.record(tx, {
        action: 'bom.created',
        targetType: 'bom',
        targetId: id,
        projectId,
        after: { name: created.name, notes: created.notes },
      });

      const bom = input.fromDesign === false ? created : await this.syncDesignInTx(tx, created);

      return this.toDto(tx, bom);
    });
  }

  async update(projectId: string, bomId: string, input: UpdateBomDto): Promise<BomDto> {
    const actor = this.context.requireActor();

    return this.db.tenant(async (tx) => {
      const before = await this.requireInTx(tx, projectId, bomId, true);

      if (before.version !== input.version) {
        throw AppError.versionConflict('bom', await this.toDto(tx, before));
      }

      const [after] = await tx
        .update(boms)
        .set({
          ...(input.name && { name: input.name }),
          ...(input.notes !== undefined && { notes: input.notes }),
          updatedAt: new Date(),
          updatedBy: actor.userId,
          version: sql`${boms.version} + 1`,
        })
        .where(eq(boms.id, bomId))
        .returning();

      await this.audit.record(tx, {
        action: 'bom.updated',
        targetType: 'bom',
        targetId: bomId,
        projectId,
        before: { name: before.name, notes: before.notes },
        after: { name: after!.name, notes: after!.notes },
      });

      return this.toDto(tx, after!);
    });
  }

  async remove(projectId: string, bomId: string): Promise<void> {
    await this.db.tenant(async (tx) => {
      const before = await this.requireInTx(tx, projectId, bomId, true);

      await tx.delete(boms).where(eq(boms.id, bomId));
      await this.audit.record(tx, {
        action: 'bom.deleted',
        targetType: 'bom',
        targetId: bomId,
        projectId,
        before: { name: before.name, notes: before.notes },
      });
    });
  }

  /** Replaces the design lines with what is placed on the project now, then reapplies rules. */
  async syncDesign(projectId: string, bomId: string): Promise<BomDto> {
    return this.db.tenant(async (tx) => {
      const bom = await this.requireInTx(tx, projectId, bomId, true);

      return this.toDto(tx, await this.syncDesignInTx(tx, bom));
    });
  }

  /**
   * Replaces the survey lines with cable by gauge (measured runs plus slack, rounded up to whole
   * spools) and the survey's transformers, then reapplies rules without their wire and
   * transformer lines. Without a catalog item to match, a custom line says what to get.
   */
  async syncSurvey(projectId: string, bomId: string): Promise<BomDto> {
    return this.db.tenant(async (tx) => {
      const bom = await this.requireInTx(tx, projectId, bomId, true);
      const materials = await this.surveys.materialsInTx(tx, projectId);

      if (!materials) {
        throw AppError.notFound('site_survey');
      }

      const removed = await tx
        .delete(bomLines)
        .where(and(eq(bomLines.bomId, bom.id), eq(bomLines.source, 'survey')))
        .returning();
      const transformerIds = materials.transformers.flatMap((t) =>
        t.accessoryId ? [t.accessoryId] : [],
      );
      const transformerModels = await this.accessories.findInTx(tx, transformerIds);
      const wires = await this.accessories.wireByGaugeInTx(
        tx,
        materials.wire.map((wire) => wire.gaugeAwg),
        [...transformerModels.values()].map((model) => model.brandId),
      );
      const lines: Parameters<BomsService['insertLines']>[2] = [];

      for (const wire of materials.wire) {
        const accessory = wires.get(wire.gaugeAwg);
        const needed = Math.ceil(wire.cableFt * (1 + WIRE_SLACK_PERCENT / 100));
        const runs = `${wire.runCount} run${wire.runCount === 1 ? '' : 's'}`;
        const measured = `${wire.cableFt} ft on ${runs} + ${WIRE_SLACK_PERCENT}% slack`;

        if (accessory) {
          const pack = accessory.packSize;
          const quantity = pack ? Math.ceil(needed / pack) * pack : needed;

          lines.push({
            itemType: 'accessory',
            accessoryId: accessory.id,
            quantity,
            source: 'survey',
            explanation: pack ? `${measured}, in ${pack} ft spools` : measured,
          });
        } else {
          lines.push({
            itemType: 'custom',
            description: `${wire.gaugeAwg} AWG low-voltage cable`,
            quantity: needed,
            source: 'survey',
            explanation: `${measured}; no ${wire.gaugeAwg} AWG cable in the catalog`,
          });
        }
      }

      const models = new Map<string, string[]>();

      for (const transformer of materials.transformers) {
        if (transformer.accessoryId) {
          models.set(transformer.accessoryId, [
            ...(models.get(transformer.accessoryId) ?? []),
            transformer.label,
          ]);
        } else {
          lines.push({
            itemType: 'custom',
            description: `${transformer.capacityW} W low-voltage transformer`,
            quantity: 1,
            source: 'survey',
            explanation: `${transformer.label} on the site survey`,
          });
        }
      }

      for (const [accessoryId, labels] of models) {
        lines.push({
          itemType: 'accessory',
          accessoryId,
          quantity: labels.length,
          source: 'survey',
          explanation: `Site survey: ${labels.join(', ')}`,
        });
      }

      await this.insertLines(tx, bom, lines, false);
      await this.recomputeBundlesInTx(tx, bom);
      await this.audit.record(tx, {
        action: 'bom.survey_synced',
        targetType: 'bom',
        targetId: bom.id,
        projectId,
        before: { surveyLines: removed.map(pickLine) },
        after: {
          wire: materials.wire,
          transformers: materials.transformers.length,
        },
      });

      return this.toDto(tx, await this.touch(tx, bom));
    });
  }

  async addLine(projectId: string, bomId: string, input: CreateBomLineDto): Promise<BomDto> {
    const given = [input.fixtureId, input.accessoryId, input.description].filter(Boolean);

    if (given.length !== 1) {
      throw new AppError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'line_item_required',
        'Give exactly one of fixtureId, accessoryId or description',
      );
    }

    return this.db.tenant(async (tx) => {
      const bom = await this.requireInTx(tx, projectId, bomId, true);

      if (input.id) {
        const [existing] = await tx.select().from(bomLines).where(eq(bomLines.id, input.id));

        if (existing) {
          if (existing.bomId !== bomId) {
            throw AppError.conflict('id_conflict', 'This id is already used. Generate a new one.');
          }

          return this.toDto(tx, bom);
        }
      }

      if (input.description) {
        await this.insertLines(tx, bom, [
          {
            id: input.id,
            itemType: 'custom',
            description: input.description,
            quantity: input.quantity,
            source: 'manual',
            notes: input.notes ?? null,
          },
        ]);
      } else {
        await this.addLinesInTx(
          tx,
          bom,
          [
            {
              fixtureId: input.fixtureId,
              accessoryId: input.accessoryId,
              quantity: input.quantity,
              source: 'manual',
              notes: input.notes ?? null,
            },
          ],
          input.id,
        );
      }

      return this.toDto(tx, await this.touch(tx, bom));
    });
  }

  async updateLine(
    projectId: string,
    bomId: string,
    lineId: string,
    input: UpdateBomLineDto,
  ): Promise<BomDto> {
    const actor = this.context.requireActor();

    return this.db.tenant(async (tx) => {
      const bom = await this.requireInTx(tx, projectId, bomId, true);
      const before = await this.requireLine(tx, bomId, lineId);

      if (before.version !== input.version) {
        const current = await this.toLineDtos(tx, [before]);

        throw AppError.versionConflict('line', current[0]);
      }

      const quantityChanged = input.quantity !== undefined && input.quantity !== before.quantity;
      // A changed bundle or survey line is the contractor's now; recomputing skips it.
      const source =
        (before.source === 'bundle' || before.source === 'survey') && quantityChanged
          ? 'manual'
          : before.source;
      const [after] = await tx
        .update(bomLines)
        .set({
          ...(input.quantity !== undefined && { quantity: input.quantity }),
          ...(input.notes !== undefined && { notes: input.notes }),
          source,
          updatedAt: new Date(),
          updatedBy: actor.userId,
          version: sql`${bomLines.version} + 1`,
        })
        .where(eq(bomLines.id, lineId))
        .returning();

      await this.audit.record(tx, {
        action: 'bom.line_changed',
        targetType: 'bom_line',
        targetId: lineId,
        projectId,
        before: pickLine(before),
        after: pickLine(after!),
        metadata: { bomId },
      });

      if (after!.itemType === 'fixture' && quantityChanged) {
        await this.recomputeBundlesInTx(tx, bom);
      }

      return this.toDto(tx, await this.touch(tx, bom));
    });
  }

  async removeLine(projectId: string, bomId: string, lineId: string): Promise<BomDto> {
    return this.db.tenant(async (tx) => {
      const bom = await this.requireInTx(tx, projectId, bomId, true);
      const before = await this.requireLine(tx, bomId, lineId);

      if (before.source === 'bundle') {
        throw AppError.conflict(
          'bundle_line',
          'Bundle rules add this line. Set its quantity to 0 to drop it from this BOM.',
        );
      }

      await tx.delete(bomLines).where(eq(bomLines.id, lineId));
      await this.audit.record(tx, {
        action: 'bom.line_removed',
        targetType: 'bom_line',
        targetId: lineId,
        projectId,
        before: pickLine(before),
        metadata: { bomId },
      });

      if (before.itemType === 'fixture') {
        await this.recomputeBundlesInTx(tx, bom);
      }

      return this.toDto(tx, await this.touch(tx, bom));
    });
  }

  /**
   * The BOM priced by one supplier, or by each supplier the company buys from: preferred first,
   * then cheapest. Lines a supplier has no price for are listed in `missingLineIds`.
   */
  async pricing(
    projectId: string,
    bomId: string,
    supplierId?: string,
  ): Promise<SupplierQuoteDto[]> {
    return this.db.tenant(async (tx) => {
      await this.requireInTx(tx, projectId, bomId);

      return this.pricingInTx(tx, bomId, supplierId);
    });
  }

  /**
   * The BOM as CSV, for a supplier's order form or a spreadsheet. With a supplier, adds its part
   * numbers and net prices. Lines at 0 are left out.
   */
  async exportCsv(
    projectId: string,
    bomId: string,
    supplierId?: string,
  ): Promise<{ filename: string; csv: string }> {
    const { bom, quote } = await this.db.tenant(async (tx) => {
      const row = await this.requireInTx(tx, projectId, bomId);
      const [first] = supplierId ? await this.pricingInTx(tx, bomId, supplierId) : [];

      return { bom: await this.toDto(tx, row), quote: first };
    });
    const prices = new Map(quote?.lines.map((line) => [line.lineId, line]));
    const header = ['Type', 'Brand', 'Model', 'Name', 'Quantity', 'Unit', 'Source', 'Notes'];
    const rows = [
      quote ? [...header, 'Supplier SKU', 'Unit price', 'Line total'] : header,
      ...bom.lines
        .filter((line) => line.quantity > 0)
        .map((line) => {
          const item = line.fixture ?? line.accessory;
          const cells = [
            line.itemType,
            item?.brandName ?? '',
            item?.model ?? '',
            item?.name ?? line.description ?? '',
            String(line.quantity),
            line.unit,
            line.source,
            line.notes ?? '',
          ];

          if (!quote) {
            return cells;
          }

          const price = prices.get(line.id);

          return [
            ...cells,
            price?.sku ?? '',
            formatCents(price?.netUnitPriceCents),
            formatCents(price?.totalCents),
          ];
        }),
    ];

    if (quote) {
      rows.push([
        '',
        '',
        '',
        `Subtotal (${quote.supplier.currency})`,
        '',
        '',
        '',
        '',
        '',
        '',
        formatCents(quote.subtotalCents),
      ]);
    }

    const name = quote ? `${bom.name} ${quote.supplier.name}` : bom.name;
    const safeName = name.replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '') || 'bom';

    return { filename: `${safeName}.csv`, csv: `${rows.map(toCsvRow).join('\r\n')}\r\n` };
  }

  // ---- For other services in this module ----

  async requireInTx(tx: Tx, projectId: string, bomId: string, forUpdate = false): Promise<BomRow> {
    await this.projects.requireInTx(tx, projectId);

    const query = tx
      .select()
      .from(boms)
      .where(and(eq(boms.id, bomId), eq(boms.projectId, projectId)));
    const [row] = forUpdate ? await query.for('update') : await query;

    if (!row) {
      throw AppError.notFound('bom');
    }

    return row;
  }

  /**
   * Adds catalog lines (each must be active), audits them, and reapplies bundle rules when a
   * fixture was added. `firstId` is the client id for the first line.
   */
  async addLinesInTx(tx: Tx, bom: BomRow, lines: NewLine[], firstId?: string): Promise<void> {
    const fixtureIds = lines.flatMap((line) => (line.fixtureId ? [line.fixtureId] : []));
    const accessoryIds = lines.flatMap((line) => (line.accessoryId ? [line.accessoryId] : []));

    await this.catalog.requireActiveFixtures(tx, fixtureIds);
    await this.accessories.requireActiveInTx(tx, accessoryIds);
    await this.insertLines(
      tx,
      bom,
      lines.map((line, index) => ({
        id: index === 0 ? firstId : undefined,
        itemType: line.fixtureId ? ('fixture' as const) : ('accessory' as const),
        fixtureId: line.fixtureId ?? null,
        accessoryId: line.accessoryId ?? null,
        quantity: line.quantity,
        source: line.source,
        notes: line.notes ?? null,
      })),
    );

    if (fixtureIds.length > 0) {
      await this.recomputeBundlesInTx(tx, bom);
    }
  }

  async toDto(tx: Tx, bom: BomRow): Promise<BomDto> {
    const rows = await tx
      .select()
      .from(bomLines)
      .where(eq(bomLines.bomId, bom.id))
      .orderBy(asc(bomLines.createdAt), asc(bomLines.id));
    const lines = await this.toLineDtos(tx, rows);

    lines.sort(
      (a, b) =>
        ITEM_ORDER[a.itemType]! - ITEM_ORDER[b.itemType]! ||
        lineName(a).localeCompare(lineName(b)) ||
        SOURCE_ORDER[a.source]! - SOURCE_ORDER[b.source]!,
    );

    return Object.assign(toSummaryDto(bom), { lines });
  }

  /**
   * For proposals: the BOM with its lines, and its price at the best supplier (preferred first,
   * then fewest unpriced lines, then cheapest). No quote when the company buys from no supplier.
   */
  async forProposalInTx(
    tx: Tx,
    projectId: string,
    bomId: string,
  ): Promise<{ bom: BomDto; quote: SupplierQuoteDto | undefined }> {
    const row = await this.requireInTx(tx, projectId, bomId);
    const [quote] = await this.pricingInTx(tx, bomId);

    return { bom: await this.toDto(tx, row), quote };
  }

  /**
   * For supplier orders: the BOM with its lines and its price at each supplier the company buys
   * from (best first, as in `pricing`), or at one supplier.
   */
  async forOrderInTx(
    tx: Tx,
    projectId: string,
    bomId: string,
    supplierId?: string,
  ): Promise<{ bom: BomDto; quotes: SupplierQuoteDto[] }> {
    const row = await this.requireInTx(tx, projectId, bomId);
    const quotes = await this.pricingInTx(tx, bomId, supplierId);

    return { bom: await this.toDto(tx, row), quotes };
  }

  // ---- Internals ----

  private async pricingInTx(
    tx: Tx,
    bomId: string,
    supplierId?: string,
  ): Promise<SupplierQuoteDto[]> {
    const lines = await tx.select().from(bomLines).where(eq(bomLines.bomId, bomId));
    const pricingLines = lines.map((line) => ({
      lineId: line.id,
      fixtureId: line.fixtureId,
      accessoryId: line.accessoryId,
      quantity: line.quantity,
    }));
    const suppliers = await this.suppliers.pricingInTx(tx, supplierId);

    return suppliers
      .map((entry) => ({
        supplier: entry.supplier,
        discountPct: entry.discountPct,
        preferred: entry.preferred,
        ...priceBom(pricingLines, entry.priceList, entry.discountPct),
      }))
      .sort(
        (a, b) =>
          Number(b.preferred) - Number(a.preferred) ||
          a.missingLineIds.length - b.missingLineIds.length ||
          a.subtotalCents - b.subtotalCents,
      );
  }

  private async syncDesignInTx(tx: Tx, bom: BomRow): Promise<BomRow> {
    const counts = await this.placements.countByFixtureInTx(tx, bom.projectId);
    const removed = await tx
      .delete(bomLines)
      .where(and(eq(bomLines.bomId, bom.id), eq(bomLines.source, 'design')))
      .returning({ fixtureId: bomLines.fixtureId, quantity: bomLines.quantity });

    await this.insertLines(
      tx,
      bom,
      [...counts].map(([fixtureId, quantity]) => ({
        itemType: 'fixture' as const,
        fixtureId,
        quantity,
        source: 'design' as const,
      })),
      false,
    );
    await this.recomputeBundlesInTx(tx, bom);

    const [synced] = await tx
      .update(boms)
      .set({ designSyncedAt: new Date(), updatedAt: new Date(), version: sql`${boms.version} + 1` })
      .where(eq(boms.id, bom.id))
      .returning();

    await this.audit.record(tx, {
      action: 'bom.design_synced',
      targetType: 'bom',
      targetId: bom.id,
      projectId: bom.projectId,
      before: { designLines: Object.fromEntries(removed.map((r) => [r.fixtureId, r.quantity])) },
      after: { designLines: Object.fromEntries(counts) },
    });

    return synced!;
  }

  /**
   * Replaces the bundle lines with what the company's rules give for the current fixture lines.
   * Rules that a manual line overrides are left out. Not audited line by line: the change that
   * caused it is.
   */
  private async recomputeBundlesInTx(tx: Tx, bom: BomRow): Promise<void> {
    await tx.delete(bomLines).where(and(eq(bomLines.bomId, bom.id), eq(bomLines.source, 'bundle')));

    const rows = await tx.select().from(bomLines).where(eq(bomLines.bomId, bom.id));
    const fromSurvey = rows.some((row) => row.source === 'survey');
    const overridden = new Set(rows.flatMap((row) => (row.ruleId ? [row.ruleId] : [])));
    const totals = new Map<string, number>();

    for (const row of rows) {
      if (row.itemType === 'fixture' && row.fixtureId) {
        totals.set(row.fixtureId, (totals.get(row.fixtureId) ?? 0) + row.quantity);
      }
    }

    const fixtures = await this.catalog.findFixtures(tx, [...totals.keys()]);
    const lines = await this.rules.accessoryLinesInTx(
      tx,
      [...totals].map(([fixtureId, quantity]) => toFixtureLine(fixtures.get(fixtureId)!, quantity)),
    );

    await this.insertLines(
      tx,
      bom,
      lines
        .filter((line) => !overridden.has(line.ruleId))
        .filter((line) => !fromSurvey || !SURVEY_KINDS.has(line.accessory.kind))
        .map((line) => ({
          itemType: 'accessory' as const,
          accessoryId: line.accessory.id,
          quantity: line.quantity,
          source: 'bundle' as const,
          ruleId: line.ruleId,
          explanation: line.explanation,
        })),
      false,
    );
  }

  private async insertLines(
    tx: Tx,
    bom: BomRow,
    lines: Array<
      Partial<Omit<BomLineRow, 'id'>> &
        Pick<BomLineRow, 'itemType' | 'quantity' | 'source'> & { id?: string }
    >,
    audited = true,
  ): Promise<void> {
    if (lines.length === 0) {
      return;
    }

    const actor = this.context.requireActor();
    const created = await tx
      .insert(bomLines)
      .values(
        lines.map((line) => ({
          ...line,
          id: line.id ?? newId(),
          companyId: bom.companyId,
          bomId: bom.id,
          createdBy: actor.userId,
          updatedBy: actor.userId,
        })),
      )
      .returning();

    if (!audited) {
      return;
    }

    for (const row of created) {
      await this.audit.record(tx, {
        action: 'bom.line_added',
        targetType: 'bom_line',
        targetId: row.id,
        projectId: bom.projectId,
        after: pickLine(row),
        metadata: { bomId: bom.id },
      });
    }
  }

  private async requireLine(tx: Tx, bomId: string, lineId: string): Promise<BomLineRow> {
    const [row] = await tx
      .select()
      .from(bomLines)
      .where(and(eq(bomLines.id, lineId), eq(bomLines.bomId, bomId)))
      .for('update');

    if (!row) {
      throw AppError.notFound('line');
    }

    return row;
  }

  private async touch(tx: Tx, bom: BomRow): Promise<BomRow> {
    const [row] = await tx
      .update(boms)
      .set({ updatedAt: new Date(), version: sql`${boms.version} + 1` })
      .where(eq(boms.id, bom.id))
      .returning();

    return row!;
  }

  private async toLineDtos(tx: Tx, rows: BomLineRow[]): Promise<BomLineDto[]> {
    const fixtures = await this.catalog.findFixtures(
      tx,
      rows.flatMap((row) => (row.fixtureId ? [row.fixtureId] : [])),
    );
    const accessories = await this.accessories.findInTx(
      tx,
      rows.flatMap((row) => (row.accessoryId ? [row.accessoryId] : [])),
    );

    return rows.map((row) => toLineDto(row, fixtures, accessories));
  }
}

function pickLine(row: BomLineRow): Record<string, unknown> {
  return {
    itemType: row.itemType,
    fixtureId: row.fixtureId,
    accessoryId: row.accessoryId,
    description: row.description,
    quantity: row.quantity,
    source: row.source,
    notes: row.notes,
  };
}

function formatCents(cents: number | null | undefined): string {
  return cents === null || cents === undefined ? '' : (cents / 100).toFixed(2);
}

function lineName(line: BomLineDto): string {
  return line.fixture?.name ?? line.accessory?.name ?? line.description ?? '';
}

function toCsvRow(cells: string[]): string {
  return cells
    .map((cell) => {
      // Cells starting with = + - @ would run as formulas in a spreadsheet.
      const safe = /^[=+\-@\t\r]/.test(cell) ? `'${cell}` : cell;

      return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
    })
    .join(',');
}

function toSummaryDto(row: BomRow): BomSummaryDto {
  return {
    id: row.id,
    projectId: row.projectId,
    name: row.name,
    notes: row.notes,
    designSyncedAt: row.designSyncedAt,
    updatedAt: row.updatedAt,
    version: row.version,
  };
}

function toLineDto(
  row: BomLineRow,
  fixtures: Map<string, FixtureWithBrand>,
  accessories: Map<string, AccessoryWithBrand>,
): BomLineDto {
  const fixture = row.fixtureId ? fixtures.get(row.fixtureId) : undefined;
  const accessory = row.accessoryId ? accessories.get(row.accessoryId) : undefined;

  return {
    id: row.id,
    itemType: row.itemType,
    fixture: fixture ? toFixtureRef(fixture) : null,
    accessory: accessory ? toAccessoryRef(accessory) : null,
    description: row.description,
    quantity: row.quantity,
    unit: accessory?.unit ?? 'each',
    source: row.source,
    ruleId: row.ruleId,
    explanation: row.explanation,
    notes: row.notes,
    version: row.version,
  };
}
