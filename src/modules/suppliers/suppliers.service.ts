import { HttpStatus, Injectable } from '@nestjs/common';
import { and, asc, eq, inArray, or, sql, type SQL } from 'drizzle-orm';

import { AppError } from '../../common/errors/app-error.js';
import { newId } from '../../common/ids.js';
import { RequestContext } from '../../common/request-context.js';
import { DatabaseService, type Tx } from '../../database/database.service.js';
import {
  companySuppliers,
  supplierItems,
  suppliers,
  type StockStatus,
} from '../../database/schema/index.js';
import { AuditService } from '../audit/audit.service.js';
import { AccessoriesService } from '../catalog/accessories.service.js';
import { CatalogService } from '../catalog/catalog.service.js';
import { netPriceCents, priceKey, type PriceListItem } from './pricing.js';
import type {
  CompanySupplierDto,
  CreateSupplierDto,
  LinkSupplierDto,
  PutSupplierItemsDto,
  SupplierDto,
  SupplierItemDto,
  UpdateSupplierDto,
} from './suppliers.dto.js';

type SupplierRow = typeof suppliers.$inferSelect;
type LinkRow = typeof companySuppliers.$inferSelect;

/** What pricing needs about one supplier for the current company. */
export interface SupplierPricing {
  supplier: SupplierDto;
  discountPct: number;
  preferred: boolean;
  priceList: Map<string, PriceListItem>;
}

/** One supplier's price for one catalog item, as the current company would buy it. */
export interface SupplierOffer {
  id: string;
  supplier: SupplierDto;
  /** The company buys here already (has linked it); its discount is in the net price. */
  linked: boolean;
  preferred: boolean;
  discountPct: number;
  fixtureId: string | null;
  accessoryId: string | null;
  sku: string;
  listPriceCents: number;
  netUnitPriceCents: number;
  stockStatus: StockStatus;
  leadTimeDays: number | null;
  minQuantity: number;
  orderMultiple: number;
  /** The price and its supplier are both still active. */
  available: boolean;
}

const SUPPLIER_FIELDS = [
  'name',
  'website',
  'orderEmail',
  'phone',
  'description',
  'minOrderCents',
  'currency',
  'active',
] as const;

/**
 * Suppliers and their price lists (global, kept by Nechtr staff), and the suppliers each company
 * buys from with its account and discount.
 */
@Injectable()
export class SuppliersService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly context: RequestContext,
    private readonly catalog: CatalogService,
    private readonly accessories: AccessoriesService,
  ) {}

  // ---- Everyone ----

  async listActive(): Promise<SupplierDto[]> {
    const rows = await this.db.tenant((tx) =>
      tx.select().from(suppliers).where(eq(suppliers.active, true)).orderBy(asc(suppliers.name)),
    );

    return rows.map(toSupplierDto);
  }

  // ---- Staff ----

  async listAll(): Promise<SupplierDto[]> {
    const rows = await this.db.system((tx) =>
      tx.select().from(suppliers).orderBy(asc(suppliers.name)),
    );

    return rows.map(toSupplierDto);
  }

  async create(input: CreateSupplierDto): Promise<SupplierDto> {
    const actor = this.context.requireActor();
    const id = newId();

    const row = await this.db.system(async (tx) => {
      const [created] = await tx
        .insert(suppliers)
        .values({
          id,
          name: input.name,
          website: input.website ?? null,
          orderEmail: input.orderEmail ?? null,
          phone: input.phone ?? null,
          description: input.description ?? null,
          minOrderCents: input.minOrderCents ?? null,
          currency: input.currency ?? 'USD',
          active: input.active ?? true,
          createdBy: actor.userId,
          updatedBy: actor.userId,
        })
        .onConflictDoNothing({ target: suppliers.name })
        .returning();

      if (!created) {
        throw supplierExists(input.name);
      }

      await this.audit.record(tx, {
        companyId: null,
        action: 'supplier.created',
        targetType: 'supplier',
        targetId: id,
        after: pickSupplier(created),
      });

      return created;
    });

    return toSupplierDto(row);
  }

  async update(id: string, input: UpdateSupplierDto): Promise<SupplierDto> {
    const actor = this.context.requireActor();

    const row = await this.db.system(async (tx) => {
      const [before] = await tx.select().from(suppliers).where(eq(suppliers.id, id)).for('update');

      if (!before) {
        throw AppError.notFound('supplier');
      }

      if (before.version !== input.version) {
        throw AppError.versionConflict('supplier', toSupplierDto(before));
      }

      if (input.name && input.name !== before.name) {
        const [clash] = await tx
          .select({ id: suppliers.id })
          .from(suppliers)
          .where(eq(suppliers.name, input.name));

        if (clash) {
          throw supplierExists(input.name);
        }
      }

      const changes: Record<string, unknown> = {};

      for (const key of SUPPLIER_FIELDS) {
        const value = input[key];

        if (
          value !== undefined &&
          (value !== null || !['name', 'currency', 'active'].includes(key))
        ) {
          changes[key] = value;
        }
      }

      const [after] = await tx
        .update(suppliers)
        .set({
          ...changes,
          updatedAt: new Date(),
          updatedBy: actor.userId,
          version: sql`${suppliers.version} + 1`,
        })
        .where(eq(suppliers.id, id))
        .returning();

      await this.audit.record(tx, {
        companyId: null,
        action: 'supplier.updated',
        targetType: 'supplier',
        targetId: id,
        before: pickSupplier(before),
        after: pickSupplier(after!),
      });

      return after!;
    });

    return toSupplierDto(row);
  }

  async listItems(supplierId: string): Promise<SupplierItemDto[]> {
    return this.db.system(async (tx) => {
      await this.requireSupplier(tx, supplierId);

      const rows = await tx
        .select()
        .from(supplierItems)
        .where(eq(supplierItems.supplierId, supplierId))
        .orderBy(asc(supplierItems.sku));

      return rows.map(toItemDto);
    });
  }

  /** Adds or updates prices for catalog items; one platform audit event per call. */
  async putItems(supplierId: string, input: PutSupplierItemsDto): Promise<SupplierItemDto[]> {
    const actor = this.context.requireActor();

    for (const item of input.items) {
      if (Boolean(item.fixtureId) === Boolean(item.accessoryId)) {
        throw new AppError(
          HttpStatus.UNPROCESSABLE_ENTITY,
          'supplier_item_invalid',
          'Each price needs exactly one of fixtureId or accessoryId',
          { sku: item.sku },
        );
      }
    }

    return this.db.system(async (tx) => {
      await this.requireSupplier(tx, supplierId);

      const fixtureIds = input.items.flatMap((i) => (i.fixtureId ? [i.fixtureId] : []));
      const accessoryIds = input.items.flatMap((i) => (i.accessoryId ? [i.accessoryId] : []));
      const fixtures = await this.catalog.findFixtures(tx, fixtureIds);
      const accessories = await this.accessories.findInTx(tx, accessoryIds);
      const unknown = [
        ...fixtureIds.filter((id) => !fixtures.has(id)),
        ...accessoryIds.filter((id) => !accessories.has(id)),
      ];

      if (unknown.length > 0) {
        throw new AppError(
          HttpStatus.UNPROCESSABLE_ENTITY,
          'catalog_item_unknown',
          'Some items are not in the catalog',
          { ids: unknown },
        );
      }

      const existing = await tx
        .select()
        .from(supplierItems)
        .where(eq(supplierItems.supplierId, supplierId));
      const byKey = new Map(existing.map((row) => [priceKey(row.fixtureId, row.accessoryId), row]));
      let added = 0;
      let updated = 0;

      for (const item of input.items) {
        const current = byKey.get(priceKey(item.fixtureId ?? null, item.accessoryId ?? null));

        if (current) {
          await tx
            .update(supplierItems)
            .set({
              sku: item.sku,
              unitPriceCents: item.unitPriceCents,
              stockStatus: item.stockStatus ?? current.stockStatus,
              leadTimeDays:
                item.leadTimeDays === undefined ? current.leadTimeDays : item.leadTimeDays,
              minQuantity: item.minQuantity ?? current.minQuantity,
              orderMultiple: item.orderMultiple ?? current.orderMultiple,
              active: item.active ?? true,
              updatedAt: new Date(),
              updatedBy: actor.userId,
              version: sql`${supplierItems.version} + 1`,
            })
            .where(eq(supplierItems.id, current.id));
          updated += 1;
        } else {
          await tx.insert(supplierItems).values({
            id: newId(),
            supplierId,
            fixtureId: item.fixtureId ?? null,
            accessoryId: item.accessoryId ?? null,
            sku: item.sku,
            unitPriceCents: item.unitPriceCents,
            stockStatus: item.stockStatus,
            leadTimeDays: item.leadTimeDays ?? null,
            minQuantity: item.minQuantity,
            orderMultiple: item.orderMultiple,
            active: item.active ?? true,
            createdBy: actor.userId,
            updatedBy: actor.userId,
          });
          added += 1;
        }
      }

      await this.audit.record(tx, {
        companyId: null,
        action: 'supplier.prices_updated',
        targetType: 'supplier',
        targetId: supplierId,
        metadata: { added, updated },
      });

      const rows = await tx
        .select()
        .from(supplierItems)
        .where(eq(supplierItems.supplierId, supplierId))
        .orderBy(asc(supplierItems.sku));

      return rows.map(toItemDto);
    });
  }

  // ---- Company ----

  async listLinked(): Promise<CompanySupplierDto[]> {
    return this.db.tenant(async (tx) => {
      const links = await tx.select().from(companySuppliers);
      const rows = await this.findSuppliers(
        tx,
        links.map((link) => link.supplierId),
      );

      return links
        .map((link) => toCompanySupplierDto(link, rows.get(link.supplierId)!))
        .sort(
          (a, b) =>
            Number(b.preferred) - Number(a.preferred) ||
            a.supplier.name.localeCompare(b.supplier.name),
        );
    });
  }

  /** Adds or updates the company's link to a supplier (audited). */
  async link(supplierId: string, input: LinkSupplierDto): Promise<CompanySupplierDto> {
    const { companyId } = this.context.requireTenant();
    const actor = this.context.requireActor();

    return this.db.tenant(async (tx) => {
      const supplier = await this.requireSupplier(tx, supplierId);

      if (!supplier.active) {
        throw new AppError(
          HttpStatus.UNPROCESSABLE_ENTITY,
          'supplier_unavailable',
          'This supplier is no longer available',
        );
      }

      const [before] = await tx
        .select()
        .from(companySuppliers)
        .where(eq(companySuppliers.supplierId, supplierId))
        .for('update');

      if (input.preferred) {
        await tx
          .update(companySuppliers)
          .set({ preferred: false, updatedAt: new Date(), updatedBy: actor.userId })
          .where(eq(companySuppliers.preferred, true));
      }

      const values = {
        accountNumber:
          input.accountNumber !== undefined ? input.accountNumber : (before?.accountNumber ?? null),
        discountPct: input.discountPct ?? before?.discountPct ?? 0,
        preferred: input.preferred ?? before?.preferred ?? false,
      };
      const [after] = before
        ? await tx
            .update(companySuppliers)
            .set({
              ...values,
              updatedAt: new Date(),
              updatedBy: actor.userId,
              version: sql`${companySuppliers.version} + 1`,
            })
            .where(eq(companySuppliers.id, before.id))
            .returning()
        : await tx
            .insert(companySuppliers)
            .values({
              ...values,
              id: newId(),
              companyId,
              supplierId,
              createdBy: actor.userId,
              updatedBy: actor.userId,
            })
            .returning();

      await this.audit.record(tx, {
        action: before ? 'supplier.link_updated' : 'supplier.linked',
        targetType: 'company_supplier',
        targetId: after!.id,
        before: before ? pickLink(before) : null,
        after: pickLink(after!),
        metadata: { supplier: supplier.name },
      });

      return toCompanySupplierDto(after!, supplier);
    });
  }

  async unlink(supplierId: string): Promise<void> {
    await this.db.tenant(async (tx) => {
      const [before] = await tx
        .delete(companySuppliers)
        .where(eq(companySuppliers.supplierId, supplierId))
        .returning();

      if (!before) {
        throw AppError.notFound('company_supplier');
      }

      await this.audit.record(tx, {
        action: 'supplier.unlinked',
        targetType: 'company_supplier',
        targetId: before.id,
        before: pickLink(before),
      });
    });
  }

  /**
   * For BOM pricing: one supplier (linked or not; no discount when not linked), or every supplier
   * the company has linked. Inactive suppliers and prices are left out.
   */
  async pricingInTx(tx: Tx, supplierId?: string): Promise<SupplierPricing[]> {
    const links = await tx
      .select()
      .from(companySuppliers)
      .where(supplierId ? eq(companySuppliers.supplierId, supplierId) : undefined);
    const ids = supplierId ? [supplierId] : links.map((link) => link.supplierId);
    const rows = await this.findSuppliers(tx, ids);

    if (supplierId && !rows.get(supplierId)?.active) {
      throw AppError.notFound('supplier');
    }

    const items =
      ids.length === 0
        ? []
        : await tx
            .select()
            .from(supplierItems)
            .where(and(inArray(supplierItems.supplierId, ids), eq(supplierItems.active, true)));
    const linkBySupplier = new Map(links.map((link) => [link.supplierId, link]));

    return ids.flatMap((id) => {
      const supplier = rows.get(id);

      if (!supplier?.active) {
        return [];
      }

      const priceList = new Map<string, PriceListItem>();

      for (const item of items) {
        if (item.supplierId === id) {
          priceList.set(priceKey(item.fixtureId, item.accessoryId)!, {
            sku: item.sku,
            unitPriceCents: item.unitPriceCents,
          });
        }
      }

      const link = linkBySupplier.get(id);

      return [
        {
          supplier: toSupplierDto(supplier),
          discountPct: link?.discountPct ?? 0,
          preferred: link?.preferred ?? false,
          priceList,
        },
      ];
    });
  }

  /**
   * For the marketplace: every active supplier's active price for these catalog items (fixture
   * and accessory ids), linked or not, with the company's own discount taken off.
   */
  async offersForItemsInTx(tx: Tx, itemIds: string[]): Promise<SupplierOffer[]> {
    if (itemIds.length === 0) {
      return [];
    }

    const offers = await this.selectOffers(
      tx,
      or(inArray(supplierItems.fixtureId, itemIds), inArray(supplierItems.accessoryId, itemIds))!,
    );

    return offers.filter((offer) => offer.available);
  }

  /** For the cart: these prices by id, including ones that have since been retired. */
  async offersByIdInTx(tx: Tx, ids: string[]): Promise<Map<string, SupplierOffer>> {
    if (ids.length === 0) {
      return new Map();
    }

    const offers = await this.selectOffers(tx, inArray(supplierItems.id, ids));

    return new Map(offers.map((offer) => [offer.id, offer]));
  }

  /** For the marketplace: the current company's links, by supplier. */
  async linksInTx(tx: Tx): Promise<Map<string, { discountPct: number; preferred: boolean }>> {
    const links = await tx.select().from(companySuppliers);

    return new Map(
      links.map((link) => [
        link.supplierId,
        { discountPct: link.discountPct, preferred: link.preferred },
      ]),
    );
  }

  private async selectOffers(tx: Tx, where: SQL): Promise<SupplierOffer[]> {
    // RLS limits company_suppliers to the current company's own link.
    const rows = await tx
      .select({ item: supplierItems, supplier: suppliers, link: companySuppliers })
      .from(supplierItems)
      .innerJoin(suppliers, eq(suppliers.id, supplierItems.supplierId))
      .leftJoin(companySuppliers, eq(companySuppliers.supplierId, supplierItems.supplierId))
      .where(where);

    return rows.map(({ item, supplier, link }) => ({
      id: item.id,
      supplier: toSupplierDto(supplier),
      linked: link !== null,
      preferred: link?.preferred ?? false,
      discountPct: link?.discountPct ?? 0,
      fixtureId: item.fixtureId,
      accessoryId: item.accessoryId,
      sku: item.sku,
      listPriceCents: item.unitPriceCents,
      netUnitPriceCents: netPriceCents(item.unitPriceCents, link?.discountPct ?? 0),
      stockStatus: item.stockStatus,
      leadTimeDays: item.leadTimeDays,
      minQuantity: item.minQuantity,
      orderMultiple: item.orderMultiple,
      available: item.active && supplier.active,
    }));
  }

  /** For orders: suppliers by id (active or not), as shown to companies. */
  async findInTx(tx: Tx, ids: string[]): Promise<Map<string, SupplierDto>> {
    const rows = await this.findSuppliers(tx, [...new Set(ids)]);

    return new Map([...rows].map(([id, row]) => [id, toSupplierDto(row)]));
  }

  /** For orders: the current company's account and discount with a supplier, if it buys there. */
  async linkInTx(
    tx: Tx,
    supplierId: string,
  ): Promise<{ accountNumber: string | null; discountPct: number } | null> {
    const [link] = await tx
      .select()
      .from(companySuppliers)
      .where(eq(companySuppliers.supplierId, supplierId));

    return link ? { accountNumber: link.accountNumber, discountPct: link.discountPct } : null;
  }

  private async requireSupplier(tx: Tx, id: string): Promise<SupplierRow> {
    const [row] = await tx.select().from(suppliers).where(eq(suppliers.id, id));

    if (!row) {
      throw AppError.notFound('supplier');
    }

    return row;
  }

  private async findSuppliers(tx: Tx, ids: string[]): Promise<Map<string, SupplierRow>> {
    if (ids.length === 0) {
      return new Map();
    }

    const rows = await tx.select().from(suppliers).where(inArray(suppliers.id, ids));

    return new Map(rows.map((row) => [row.id, row]));
  }
}

function supplierExists(name: string): AppError {
  return AppError.conflict('supplier_exists', `A supplier named ${name} already exists`);
}

function pickSupplier(row: SupplierRow): Record<string, unknown> {
  return Object.fromEntries(SUPPLIER_FIELDS.map((key) => [key, row[key]]));
}

function pickLink(row: LinkRow): Record<string, unknown> {
  return {
    supplierId: row.supplierId,
    accountNumber: row.accountNumber,
    discountPct: row.discountPct,
    preferred: row.preferred,
  };
}

export function toSupplierDto(row: SupplierRow): SupplierDto {
  return {
    id: row.id,
    name: row.name,
    website: row.website,
    orderEmail: row.orderEmail,
    phone: row.phone,
    description: row.description,
    minOrderCents: row.minOrderCents,
    currency: row.currency,
    active: row.active,
    version: row.version,
  };
}

function toItemDto(row: typeof supplierItems.$inferSelect): SupplierItemDto {
  return {
    id: row.id,
    fixtureId: row.fixtureId,
    accessoryId: row.accessoryId,
    sku: row.sku,
    unitPriceCents: row.unitPriceCents,
    stockStatus: row.stockStatus,
    leadTimeDays: row.leadTimeDays,
    minQuantity: row.minQuantity,
    orderMultiple: row.orderMultiple,
    active: row.active,
  };
}

function toCompanySupplierDto(link: LinkRow, supplier: SupplierRow): CompanySupplierDto {
  return {
    supplier: toSupplierDto(supplier),
    accountNumber: link.accountNumber,
    discountPct: link.discountPct,
    preferred: link.preferred,
    version: link.version,
  };
}
