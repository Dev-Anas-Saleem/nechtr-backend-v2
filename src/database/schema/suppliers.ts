import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  doublePrecision,
  index,
  integer,
  pgTable,
  text,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import { accessories, fixtures } from './catalog.js';
import { businessColumns } from './columns.js';
import { companies } from './companies.js';

/**
 * Distributors contractors order from. Global like the catalog: Nechtr staff keep suppliers and
 * their price lists; companies link the ones they buy from.
 */
export const suppliers = pgTable(
  'suppliers',
  {
    id: uuid('id').primaryKey(),
    name: text('name').notNull(),
    website: text('website'),
    orderEmail: text('order_email'),
    phone: text('phone'),
    /** What they carry and where they ship, shown in the marketplace. */
    description: text('description'),
    /** Orders below this usually cost extra or are refused. A warning in the cart, not a block. */
    minOrderCents: integer('min_order_cents'),
    currency: text('currency').notNull().default('USD'),
    active: boolean('active').notNull().default(true),
    ...businessColumns(),
  },
  (t) => [
    unique('suppliers_name_key').on(t.name),
    check('suppliers_currency_check', sql`${t.currency} ~ '^[A-Z]{3}$'`),
    check('suppliers_min_order_check', sql`${t.minOrderCents} IS NULL OR ${t.minOrderCents} >= 0`),
  ],
);

/** What the supplier last told us about stock. Not a live feed: `unknown` until staff set it. */
export const STOCK_STATUSES = [
  'in_stock',
  'low_stock',
  'backorder',
  'special_order',
  'unknown',
] as const;
export type StockStatus = (typeof STOCK_STATUSES)[number];

/** A supplier's part number and list price for one catalog fixture or accessory. */
export const supplierItems = pgTable(
  'supplier_items',
  {
    id: uuid('id').primaryKey(),
    supplierId: uuid('supplier_id')
      .notNull()
      .references(() => suppliers.id),
    fixtureId: uuid('fixture_id').references(() => fixtures.id),
    accessoryId: uuid('accessory_id').references(() => accessories.id),
    sku: text('sku').notNull(),
    /** List price per unit (per foot for wire), in the supplier's currency, in cents. */
    unitPriceCents: integer('unit_price_cents').notNull(),
    stockStatus: text('stock_status').$type<StockStatus>().notNull().default('unknown'),
    /** Usual days from order to delivery. Null when unknown. */
    leadTimeDays: integer('lead_time_days'),
    /** The fewest units the supplier sells at once, and the step above that (a 250 ft spool). */
    minQuantity: integer('min_quantity').notNull().default(1),
    orderMultiple: integer('order_multiple').notNull().default(1),
    active: boolean('active').notNull().default(true),
    ...businessColumns(),
  },
  (t) => [
    uniqueIndex('supplier_items_fixture_key')
      .on(t.supplierId, t.fixtureId)
      .where(sql`${t.fixtureId} IS NOT NULL`),
    uniqueIndex('supplier_items_accessory_key')
      .on(t.supplierId, t.accessoryId)
      .where(sql`${t.accessoryId} IS NOT NULL`),
    index('supplier_items_supplier_idx').on(t.supplierId),
    check('supplier_items_item_check', sql`(${t.fixtureId} IS NULL) <> (${t.accessoryId} IS NULL)`),
    check('supplier_items_price_check', sql`${t.unitPriceCents} >= 0`),
    check(
      'supplier_items_stock_check',
      sql`${t.stockStatus} IN ('in_stock', 'low_stock', 'backorder', 'special_order', 'unknown')`,
    ),
    check(
      'supplier_items_quantities_check',
      sql`${t.minQuantity} >= 1 AND ${t.orderMultiple} >= 1
        AND (${t.leadTimeDays} IS NULL OR ${t.leadTimeDays} BETWEEN 0 AND 730)`,
    ),
    // The marketplace looks offers up by item.
    index('supplier_items_fixture_idx').on(t.fixtureId),
    index('supplier_items_accessory_idx').on(t.accessoryId),
  ],
);

/** A supplier a company buys from, with its account and discount. */
export const companySuppliers = pgTable(
  'company_suppliers',
  {
    id: uuid('id').primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    supplierId: uuid('supplier_id')
      .notNull()
      .references(() => suppliers.id),
    accountNumber: text('account_number'),
    /** Off list price, 0 to 100. */
    discountPct: doublePrecision('discount_pct').notNull().default(0),
    preferred: boolean('preferred').notNull().default(false),
    ...businessColumns(),
  },
  (t) => [
    unique('company_suppliers_supplier_key').on(t.companyId, t.supplierId),
    uniqueIndex('company_suppliers_preferred_key')
      .on(t.companyId)
      .where(sql`${t.preferred}`),
    check(
      'company_suppliers_discount_check',
      sql`${t.discountPct} >= 0 AND ${t.discountPct} <= 100`,
    ),
  ],
);
