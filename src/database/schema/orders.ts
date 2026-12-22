import { sql } from 'drizzle-orm';
import {
  check,
  date,
  doublePrecision,
  foreignKey,
  index,
  integer,
  pgTable,
  text,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';

import { accessories, fixtures } from './catalog.js';
import { businessColumns, timestamptz } from './columns.js';
import { companies } from './companies.js';
import { documents } from './documents.js';
import { projects } from './projects.js';
import { proposals } from './proposals.js';
import { suppliers } from './suppliers.js';

/**
 * - draft: being put together; the only state whose lines can change, or that can be deleted
 * - sent: placed with the supplier (emailed, or ordered by phone or portal and marked sent)
 * - confirmed: the supplier confirmed it, usually with their order number and a delivery date
 * - delivered: every line has arrived; final
 * - cancelled: called off before it all arrived; final
 *
 * Partly delivered is not stored: it shows from the lines' received quantities.
 */
export const PURCHASE_ORDER_STATUSES = [
  'draft',
  'sent',
  'confirmed',
  'delivered',
  'cancelled',
] as const;
export type PurchaseOrderStatus = (typeof PURCHASE_ORDER_STATUSES)[number];

/**
 * An order to one supplier, for a project (usually made from the BOM of the signed option) or for
 * the shop's own stock (no project).
 * Prices are the supplier's net prices (list less the company's discount) when it was made, so a
 * later price list change never changes an order already placed.
 */
export const purchaseOrders = pgTable(
  'purchase_orders',
  {
    id: uuid('id').primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    /** Null for shop stock: no deposit to wait for and no project stage to move. */
    projectId: uuid('project_id'),
    supplierId: uuid('supplier_id')
      .notNull()
      .references(() => suppliers.id),
    /** The signed proposal it delivers, when made from one. */
    proposalId: uuid('proposal_id'),
    /** The BOM it was made from. No foreign key: deleting a BOM must not touch placed orders. */
    bomId: uuid('bom_id'),
    /**
     * The marketplace checkout that made it. The same for each supplier's order of one checkout,
     * so a retried checkout finds the orders the first one made.
     */
    checkoutId: uuid('checkout_id'),
    /** Per company, from 1001, for the office and the supplier to refer to. */
    number: integer('number').notNull(),
    status: text('status').$type<PurchaseOrderStatus>().notNull().default('draft'),
    currency: text('currency').notNull(),
    /** The company's discount with this supplier and its account number, when made. */
    discountPct: doublePrecision('discount_pct').notNull().default(0),
    accountNumber: text('account_number'),
    /** Where to deliver: the job site by default, or the shop. */
    shipTo: text('ship_to'),
    neededBy: date('needed_by', { mode: 'string' }),
    /** A note to the supplier, printed on the order. */
    notes: text('notes'),
    /** Sum of the priced lines. Lines without a price (custom, or not on the list) add nothing. */
    subtotalCents: integer('subtotal_cents').notNull().default(0),
    sentAt: timestamptz('sent_at'),
    sentBy: uuid('sent_by'),
    /** The address it was emailed to; null when ordered some other way. */
    sentTo: text('sent_to'),
    confirmedAt: timestamptz('confirmed_at'),
    /** The supplier's own order or confirmation number. */
    supplierReference: text('supplier_reference'),
    expectedOn: date('expected_on', { mode: 'string' }),
    deliveredAt: timestamptz('delivered_at'),
    cancelledAt: timestamptz('cancelled_at'),
    cancelReason: text('cancel_reason'),
    /** The printable order, made when it is sent. */
    documentId: uuid('document_id'),
    ...businessColumns(),
  },
  (t) => [
    foreignKey({
      name: 'purchase_orders_project_fk',
      columns: [t.companyId, t.projectId],
      foreignColumns: [projects.companyId, projects.id],
    }),
    foreignKey({
      name: 'purchase_orders_proposal_fk',
      columns: [t.companyId, t.proposalId],
      foreignColumns: [proposals.companyId, proposals.id],
    }),
    foreignKey({
      name: 'purchase_orders_document_fk',
      columns: [t.companyId, t.documentId],
      foreignColumns: [documents.companyId, documents.id],
    }),
    unique('purchase_orders_company_id_key').on(t.companyId, t.id),
    unique('purchase_orders_number_key').on(t.companyId, t.number),
    unique('purchase_orders_checkout_key').on(t.companyId, t.checkoutId, t.supplierId),
    index('purchase_orders_project_idx').on(t.projectId, t.createdAt),
    index('purchase_orders_company_status_idx').on(t.companyId, t.status, t.createdAt),
    check(
      'purchase_orders_status_check',
      sql`${t.status} IN ('draft', 'sent', 'confirmed', 'delivered', 'cancelled')`,
    ),
    check(
      'purchase_orders_amounts_check',
      sql`${t.subtotalCents} >= 0 AND ${t.discountPct} BETWEEN 0 AND 100`,
    ),
    check(
      'purchase_orders_sent_check',
      sql`${t.status} IN ('draft', 'cancelled') OR ${t.sentAt} IS NOT NULL`,
    ),
  ],
);

export const ORDER_ITEM_TYPES = ['fixture', 'accessory', 'custom'] as const;
export type OrderItemType = (typeof ORDER_ITEM_TYPES)[number];

/** One thing to order. Name and part number are copied in, so the order reads the same later. */
export const purchaseOrderLines = pgTable(
  'purchase_order_lines',
  {
    id: uuid('id').primaryKey(),
    companyId: uuid('company_id').notNull(),
    orderId: uuid('order_id').notNull(),
    position: integer('position').notNull().default(0),
    itemType: text('item_type').$type<OrderItemType>().notNull(),
    fixtureId: uuid('fixture_id').references(() => fixtures.id),
    accessoryId: uuid('accessory_id').references(() => accessories.id),
    /** Brand, model and name for catalog lines; what it is for custom lines. */
    description: text('description').notNull(),
    /** The supplier's part number. */
    sku: text('sku'),
    quantity: integer('quantity').notNull(),
    /** "each" or "ft". */
    unit: text('unit').notNull().default('each'),
    /** Net of the company's discount, in cents. Null when the supplier has no price for it. */
    unitPriceCents: integer('unit_price_cents'),
    totalCents: integer('total_cents'),
    receivedQuantity: integer('received_quantity').notNull().default(0),
    /** The BOM line it came from. */
    bomLineId: uuid('bom_line_id'),
    ...businessColumns(),
  },
  (t) => [
    foreignKey({
      name: 'purchase_order_lines_order_fk',
      columns: [t.companyId, t.orderId],
      foreignColumns: [purchaseOrders.companyId, purchaseOrders.id],
    }).onDelete('cascade'),
    index('purchase_order_lines_order_idx').on(t.orderId, t.position),
    check(
      'purchase_order_lines_item_type_check',
      sql`${t.itemType} IN ('fixture', 'accessory', 'custom')`,
    ),
    check(
      'purchase_order_lines_item_check',
      sql`(${t.itemType} = 'fixture' AND ${t.fixtureId} IS NOT NULL AND ${t.accessoryId} IS NULL)
        OR (${t.itemType} = 'accessory' AND ${t.accessoryId} IS NOT NULL AND ${t.fixtureId} IS NULL)
        OR (${t.itemType} = 'custom' AND ${t.fixtureId} IS NULL AND ${t.accessoryId} IS NULL)`,
    ),
    check(
      'purchase_order_lines_quantity_check',
      sql`${t.quantity} > 0 AND ${t.receivedQuantity} BETWEEN 0 AND ${t.quantity}
        AND (${t.unitPriceCents} IS NULL OR ${t.unitPriceCents} >= 0)
        AND (${t.totalCents} IS NULL OR ${t.totalCents} >= 0)`,
    ),
  ],
);
