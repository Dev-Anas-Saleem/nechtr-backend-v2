import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  index,
  integer,
  pgTable,
  text,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';

import { businessColumns } from './columns.js';
import { companies } from './companies.js';
import { users } from './identity.js';
import { supplierItems } from './suppliers.js';

/**
 * A member's marketplace cart: one per person per company, kept until checked out. `version`
 * goes up with every change to the lines, so a checkout can't miss an edit from another device.
 */
export const marketplaceCarts = pgTable(
  'marketplace_carts',
  {
    id: uuid('id').primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    ...businessColumns(),
  },
  (t) => [
    unique('marketplace_carts_company_id_key').on(t.companyId, t.id),
    unique('marketplace_carts_user_key').on(t.companyId, t.userId),
  ],
);

/** One supplier's offer in a cart. The offer decides the supplier, so a cart can mix them. */
export const marketplaceCartLines = pgTable(
  'marketplace_cart_lines',
  {
    id: uuid('id').primaryKey(),
    companyId: uuid('company_id').notNull(),
    cartId: uuid('cart_id').notNull(),
    supplierItemId: uuid('supplier_item_id')
      .notNull()
      .references(() => supplierItems.id),
    quantity: integer('quantity').notNull(),
    /** Net unit price and currency when it was last put in, to point out a change since. */
    unitPriceCents: integer('unit_price_cents').notNull(),
    currency: text('currency').notNull(),
    ...businessColumns(),
  },
  (t) => [
    foreignKey({
      name: 'marketplace_cart_lines_cart_fk',
      columns: [t.companyId, t.cartId],
      foreignColumns: [marketplaceCarts.companyId, marketplaceCarts.id],
    }).onDelete('cascade'),
    unique('marketplace_cart_lines_item_key').on(t.cartId, t.supplierItemId),
    index('marketplace_cart_lines_cart_idx').on(t.cartId, t.createdAt),
    check(
      'marketplace_cart_lines_numbers_check',
      sql`${t.quantity} > 0 AND ${t.unitPriceCents} >= 0`,
    ),
  ],
);
