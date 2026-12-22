import { Injectable } from '@nestjs/common';
import { inArray, sql, type SQL } from 'drizzle-orm';

import { AppError } from '../../common/errors/app-error.js';
import { decodeTextCursor, encodeTextCursor } from '../../common/http/cursor.js';
import { escapeLike } from '../../common/like.js';
import { DatabaseService, type Tx } from '../../database/database.service.js';
import { fixtureBrands } from '../../database/schema/index.js';
import type { AccessoryDto } from '../catalog/accessories.dto.js';
import { AccessoriesService, toAccessoryDto } from '../catalog/accessories.service.js';
import type { BrandDto, FixtureDto } from '../catalog/catalog.dto.js';
import { CatalogService, toFixtureDto } from '../catalog/catalog.service.js';
import { CompanySettingsService } from '../companies/company-settings.service.js';
import { SuppliersService, type SupplierOffer } from '../suppliers/suppliers.service.js';
import type {
  MarketplaceBrandDto,
  MarketplaceItemDto,
  MarketplaceItemType,
  MarketplacePageDto,
  MarketplaceQueryDto,
  MarketplaceSupplierDto,
  OfferDto,
} from './marketplace.dto.js';

/** A catalog fixture or accessory as the marketplace sells it. */
export interface CatalogItem {
  id: string;
  itemType: MarketplaceItemType;
  fixture: FixtureDto | null;
  accessory: AccessoryDto | null;
  /** It and its brand are both still active. */
  active: boolean;
}

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/**
 * Everything for sale: catalog fixtures and accessories with at least one active supplier price,
 * and every supplier's offer on each. A read model over the catalog and suppliers tables (never
 * written here); the prices themselves come from SuppliersService, as BOMs and orders use them.
 */
@Injectable()
export class MarketplaceItemsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly catalog: CatalogService,
    private readonly accessories: AccessoriesService,
    private readonly suppliers: SuppliersService,
    private readonly settings: CompanySettingsService,
  ) {}

  async search(query: MarketplaceQueryDto): Promise<MarketplacePageDto> {
    return this.db.tenant(async (tx) => {
      const { currency } = await this.settings.getInTx(tx);
      const byPrice = query.sort === 'price';
      const { rows } = await tx.execute<{ id: string; name: string; price: string }>(sql`
        WITH offers AS (${offersSql(query, byPrice ? currency : null)}),
        items AS (${ITEMS_SQL})
        SELECT i.id, i.name, min(o.net_cents)::text AS price
        FROM items i
        JOIN offers o ON o.item_id = i.id
        WHERE ${itemFilters(query)}
        GROUP BY i.id, i.name
        ${query.cursor ? sql`HAVING ${after(query.cursor, byPrice)}` : sql``}
        ORDER BY ${byPrice ? sql`min(o.net_cents)` : sql`i.name`}, i.id
        LIMIT ${query.limit + 1}
      `);
      const page = rows.slice(0, query.limit);
      const last = page.at(-1);

      return {
        items: await this.toDtosInTx(
          tx,
          page.map((row) => row.id),
          currency,
          (offer) => matchesOffer(offer, query, byPrice ? currency : null),
        ),
        nextCursor:
          rows.length > query.limit && last
            ? encodeTextCursor(byPrice ? last.price : last.name, last.id)
            : null,
      };
    });
  }

  /** One item with every supplier's offer, to compare. Empty offers: nobody sells it now. */
  async get(id: string): Promise<MarketplaceItemDto> {
    return this.db.tenant(async (tx) => {
      const { currency } = await this.settings.getInTx(tx);
      const [item] = await this.toDtosInTx(tx, [id], currency);

      if (!item) {
        throw AppError.notFound('marketplace_item');
      }

      return item;
    });
  }

  /** Brands with something for sale, by name. */
  async brands(): Promise<MarketplaceBrandDto[]> {
    return this.db.tenant(async (tx) => {
      const { rows } = await tx.execute<{
        brand: BrandDto;
        items: number;
        suppliers: number;
      }>(sql`
        WITH offers AS (${offersSql({}, null)}),
        items AS (${ITEMS_SQL})
        SELECT json_build_object('id', b.id, 'name', b.name, 'website', b.website,
            'active', b.active, 'version', b.version) AS brand,
          count(DISTINCT i.id)::int AS items,
          count(DISTINCT o.supplier_id)::int AS suppliers
        FROM items i
        JOIN offers o ON o.item_id = i.id
        JOIN fixture_brands b ON b.id = i.brand_id
        GROUP BY b.id
        ORDER BY b.name
      `);

      return rows.map((row) => ({
        brand: row.brand,
        itemCount: row.items,
        supplierCount: row.suppliers,
      }));
    });
  }

  /** Active suppliers with something for sale: the ones the company buys from first. */
  async listSuppliers(): Promise<MarketplaceSupplierDto[]> {
    return this.db.tenant(async (tx) => {
      const { rows } = await tx.execute<{
        supplier_id: string;
        items: number;
        brands: string[];
      }>(sql`
        WITH offers AS (${offersSql({}, null)}),
        items AS (${ITEMS_SQL})
        SELECT o.supplier_id,
          count(DISTINCT i.id)::int AS items,
          json_agg(DISTINCT i.brand_name ORDER BY i.brand_name) AS brands
        FROM items i
        JOIN offers o ON o.item_id = i.id
        GROUP BY o.supplier_id
      `);
      const suppliers = await this.suppliers.findInTx(
        tx,
        rows.map((row) => row.supplier_id),
      );
      const links = await this.suppliers.linksInTx(tx);

      return rows
        .map((row) => {
          const link = links.get(row.supplier_id);

          return {
            supplier: suppliers.get(row.supplier_id)!,
            linked: link !== undefined,
            preferred: link?.preferred ?? false,
            discountPct: link?.discountPct ?? 0,
            itemCount: row.items,
            brands: row.brands,
          };
        })
        .sort(
          (a, b) =>
            Number(b.preferred) - Number(a.preferred) ||
            Number(b.linked) - Number(a.linked) ||
            a.supplier.name.localeCompare(b.supplier.name),
        );
    });
  }

  /** For the cart: catalog items by id, including retired ones (marked not active). */
  async findInTx(tx: Tx, ids: string[]): Promise<Map<string, CatalogItem>> {
    const fixtures = await this.catalog.findFixtures(tx, ids);
    const accessories = await this.accessories.findInTx(
      tx,
      ids.filter((id) => !fixtures.has(id)),
    );
    const brandIds = [...fixtures.values(), ...accessories.values()].map((row) => row.brandId);
    const brands =
      brandIds.length === 0
        ? []
        : await tx
            .select({ id: fixtureBrands.id, active: fixtureBrands.active })
            .from(fixtureBrands)
            .where(inArray(fixtureBrands.id, [...new Set(brandIds)]));
    const activeBrands = new Set(brands.flatMap((brand) => (brand.active ? [brand.id] : [])));
    const found = new Map<string, CatalogItem>();

    for (const row of fixtures.values()) {
      found.set(row.id, {
        id: row.id,
        itemType: 'fixture',
        fixture: toFixtureDto(row),
        accessory: null,
        active: row.active && activeBrands.has(row.brandId),
      });
    }

    for (const row of accessories.values()) {
      found.set(row.id, {
        id: row.id,
        itemType: 'accessory',
        fixture: null,
        accessory: toAccessoryDto(row),
        active: row.active && activeBrands.has(row.brandId),
      });
    }

    return found;
  }

  /** Items in the order given, each with its offers best first. Retired items are left out. */
  private async toDtosInTx(
    tx: Tx,
    ids: string[],
    currency: string,
    keep: (offer: SupplierOffer) => boolean = () => true,
  ): Promise<MarketplaceItemDto[]> {
    const items = await this.findInTx(tx, ids);
    const offers = (await this.suppliers.offersForItemsInTx(tx, ids)).filter(keep);
    const byItem = new Map<string, SupplierOffer[]>();

    for (const offer of offers) {
      const itemId = (offer.fixtureId ?? offer.accessoryId)!;

      byItem.set(itemId, [...(byItem.get(itemId) ?? []), offer]);
    }

    return ids.flatMap((id) => {
      const item = items.get(id);

      if (!item?.active) {
        return [];
      }

      return [
        {
          id,
          itemType: item.itemType,
          fixture: item.fixture,
          accessory: item.accessory,
          offers: (byItem.get(id) ?? []).sort(bestFirst(currency)).map(toOfferDto),
        },
      ];
    });
  }
}

type OfferFilter = Pick<MarketplaceQueryDto, 'supplierId' | 'mySuppliers' | 'inStock'>;

/**
 * Active prices of active suppliers, net of the company's discount. RLS leaves only the current
 * company's rows in company_suppliers. The net price is worked out as `netPriceCents` does.
 */
function offersSql(filter: OfferFilter, currency: string | null): SQL {
  const conditions: SQL[] = [sql`si.active`, sql`s.active`];

  if (filter.supplierId) {
    conditions.push(sql`si.supplier_id = ${filter.supplierId}::uuid`);
  }

  if (filter.mySuppliers) {
    conditions.push(sql`cs.id IS NOT NULL`);
  }

  if (filter.inStock) {
    conditions.push(sql`si.stock_status IN ('in_stock', 'low_stock')`);
  }

  if (currency) {
    conditions.push(sql`s.currency = ${currency}`);
  }

  return sql`
    SELECT coalesce(si.fixture_id, si.accessory_id) AS item_id, si.supplier_id, si.sku,
      floor(si.unit_price_cents * (1 - coalesce(cs.discount_pct, 0) / 100) + 0.5)::int AS net_cents
    FROM supplier_items si
    JOIN suppliers s ON s.id = si.supplier_id
    LEFT JOIN company_suppliers cs ON cs.supplier_id = si.supplier_id
    WHERE ${sql.join(conditions, sql` AND `)}`;
}

/** The same filter for offers already loaded, so a page only shows the offers it matched on. */
function matchesOffer(offer: SupplierOffer, filter: OfferFilter, currency: string | null): boolean {
  return (
    (!filter.supplierId || offer.supplier.id === filter.supplierId) &&
    (!filter.mySuppliers || offer.linked) &&
    (!filter.inStock || ['in_stock', 'low_stock'].includes(offer.stockStatus)) &&
    (!currency || offer.supplier.currency === currency)
  );
}

const ITEMS_SQL = sql`
  SELECT f.id, 'fixture' AS item_type, f.fixture_type AS category, f.name, f.model, f.aliases,
    f.brand_id, b.name AS brand_name
  FROM fixtures f JOIN fixture_brands b ON b.id = f.brand_id
  WHERE f.active AND b.active
  UNION ALL
  SELECT a.id, 'accessory', a.kind, a.name, a.model, a.aliases, a.brand_id, b.name
  FROM accessories a JOIN fixture_brands b ON b.id = a.brand_id
  WHERE a.active AND b.active`;

function itemFilters(query: MarketplaceQueryDto): SQL {
  const conditions: SQL[] = [sql`true`];

  if (query.itemType) {
    conditions.push(sql`i.item_type = ${query.itemType}`);
  }

  if (query.fixtureType) {
    conditions.push(sql`i.item_type = 'fixture' AND i.category = ${query.fixtureType}`);
  }

  if (query.accessoryKind) {
    conditions.push(sql`i.item_type = 'accessory' AND i.category = ${query.accessoryKind}`);
  }

  if (query.brandId) {
    conditions.push(sql`i.brand_id = ${query.brandId}::uuid`);
  }

  if (query.q?.trim()) {
    const pattern = `%${escapeLike(query.q.trim())}%`;

    conditions.push(
      sql`(i.name ILIKE ${pattern} OR i.model ILIKE ${pattern} OR i.brand_name ILIKE ${pattern}
        OR o.sku ILIKE ${pattern} OR array_to_string(i.aliases, ' ') ILIKE ${pattern})`,
    );
  }

  return sql.join(conditions, sql` AND `);
}

/** The rows after a cursor, in the order of the sort it was made with. */
function after(cursor: string, byPrice: boolean): SQL {
  const { value, id } = decodeTextCursor(cursor);

  if (!UUID.test(id) || (byPrice && !/^\d{1,9}$/.test(value))) {
    throw AppError.badRequest('invalid_cursor', 'The pagination cursor is not valid');
  }

  return byPrice
    ? sql`(min(o.net_cents), i.id) > (${value}::int, ${id}::uuid)`
    : sql`(i.name, i.id) > (${value}::text, ${id}::uuid)`;
}

function bestFirst(currency: string): (a: SupplierOffer, b: SupplierOffer) => number {
  return (a, b) =>
    Number(b.supplier.currency === currency) - Number(a.supplier.currency === currency) ||
    a.netUnitPriceCents - b.netUnitPriceCents ||
    Number(b.preferred) - Number(a.preferred) ||
    Number(b.linked) - Number(a.linked) ||
    a.supplier.name.localeCompare(b.supplier.name);
}

function toOfferDto(offer: SupplierOffer): OfferDto {
  return {
    id: offer.id,
    supplier: offer.supplier,
    linked: offer.linked,
    preferred: offer.preferred,
    sku: offer.sku,
    listPriceCents: offer.listPriceCents,
    discountPct: offer.discountPct,
    netUnitPriceCents: offer.netUnitPriceCents,
    currency: offer.supplier.currency,
    stockStatus: offer.stockStatus,
    leadTimeDays: offer.leadTimeDays,
    minQuantity: offer.minQuantity,
    orderMultiple: offer.orderMultiple,
  };
}
