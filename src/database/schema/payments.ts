import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  text,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import { businessColumns, timestamptz } from './columns.js';
import { companies } from './companies.js';
import { customers } from './customers.js';
import { documents } from './documents.js';
import { projects } from './projects.js';
import { proposals } from './proposals.js';

/**
 * The contractor's own Stripe account (Stripe Connect), where their clients' payments go. Made
 * when they start setting up payments; Stripe verifies them during onboarding and webhooks copy
 * what they may do (`charges_enabled`) here.
 */
export const paymentAccounts = pgTable(
  'payment_accounts',
  {
    companyId: uuid('company_id')
      .primaryKey()
      .references(() => companies.id),
    stripeAccountId: text('stripe_account_id').notNull(),
    /** Can take card and bank payments. */
    chargesEnabled: boolean('charges_enabled').notNull().default(false),
    /** Stripe can pay money out to their bank. */
    payoutsEnabled: boolean('payouts_enabled').notNull().default(false),
    /** They finished Stripe's onboarding form (Stripe may still be checking it). */
    detailsSubmitted: boolean('details_submitted').notNull().default(false),
    country: text('country').notNull(),
    /** What Stripe still needs from them, when anything (requirements.currently_due). */
    requirementsDue: jsonb('requirements_due').$type<string[]>().notNull().default([]),
    stripeSyncedAt: timestamptz('stripe_synced_at'),
    ...businessColumns(),
  },
  (t) => [uniqueIndex('payment_accounts_stripe_account_key').on(t.stripeAccountId)],
);

/**
 * - deposit: the deposit of a signed proposal, to start the job
 * - progress: a part payment along the way
 * - final: what is left of a signed proposal once the work is done
 * - other: anything else (a service call, an add-on)
 */
export const INVOICE_KINDS = ['deposit', 'progress', 'final', 'other'] as const;
export type InvoiceKind = (typeof INVOICE_KINDS)[number];

/**
 * - draft: being written; can be changed or deleted
 * - open: issued (numbered, frozen, PDF made); the client can pay it
 * - paid: paid in full; final
 * - void: cancelled after issuing; final (the number is not reused)
 *
 * Partly paid and overdue are not stored: they show from `amount_paid_cents` and `due_on`.
 */
export const INVOICE_STATUSES = ['draft', 'open', 'paid', 'void'] as const;
export type InvoiceStatus = (typeof INVOICE_STATUSES)[number];

/** One line of an invoice. Amounts in the invoice's currency, in cents. */
export interface InvoiceLine {
  description: string;
  quantity: number;
  unitPriceCents: number;
  amountCents: number;
}

/**
 * A bill to a client for a project: usually the deposit or the balance of a signed proposal.
 * Edited as a draft, frozen and numbered when issued; payments (online through the client link,
 * or recorded by hand) add up in `amount_paid_cents` until it is paid.
 */
export const invoices = pgTable(
  'invoices',
  {
    id: uuid('id').primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    projectId: uuid('project_id').notNull(),
    customerId: uuid('customer_id'),
    /** The signed proposal it bills, when it does. */
    proposalId: uuid('proposal_id'),
    kind: text('kind').$type<InvoiceKind>().notNull(),
    /** Per company, from 1001, set when issued. */
    number: integer('number'),
    title: text('title').notNull(),
    status: text('status').$type<InvoiceStatus>().notNull().default('draft'),
    currency: text('currency').notNull(),
    lines: jsonb('lines').$type<InvoiceLine[]>().notNull().default([]),
    /** Applied to the subtotal. Proposal invoices are 0: the proposal's total already has tax. */
    taxRatePercent: numeric('tax_rate_percent', { precision: 6, scale: 3, mode: 'number' })
      .notNull()
      .default(0),
    subtotalCents: integer('subtotal_cents').notNull().default(0),
    taxCents: integer('tax_cents').notNull().default(0),
    totalCents: integer('total_cents').notNull().default(0),
    amountPaidCents: integer('amount_paid_cents').notNull().default(0),
    /** A note to the client on the invoice. */
    notes: text('notes'),
    /** Date the client should pay by, in the company's time zone. */
    dueOn: date('due_on', { mode: 'string' }),
    /** Whether the client may pay by card or bank online (needs a payment account). */
    allowOnlinePayment: boolean('allow_online_payment').notNull().default(true),
    issuedAt: timestamptz('issued_at'),
    issuedBy: uuid('issued_by'),
    paidAt: timestamptz('paid_at'),
    voidedAt: timestamptz('voided_at'),
    voidReason: text('void_reason'),
    documentId: uuid('document_id'),
    ...businessColumns(),
  },
  (t) => [
    foreignKey({
      name: 'invoices_project_fk',
      columns: [t.companyId, t.projectId],
      foreignColumns: [projects.companyId, projects.id],
    }),
    foreignKey({
      name: 'invoices_customer_fk',
      columns: [t.companyId, t.customerId],
      foreignColumns: [customers.companyId, customers.id],
    }),
    foreignKey({
      name: 'invoices_proposal_fk',
      columns: [t.companyId, t.proposalId],
      foreignColumns: [proposals.companyId, proposals.id],
    }),
    foreignKey({
      name: 'invoices_document_fk',
      columns: [t.companyId, t.documentId],
      foreignColumns: [documents.companyId, documents.id],
    }),
    unique('invoices_company_id_key').on(t.companyId, t.id),
    unique('invoices_number_key').on(t.companyId, t.number),
    index('invoices_project_idx').on(t.projectId, t.createdAt),
    index('invoices_company_status_idx').on(t.companyId, t.status, t.dueOn),
    check('invoices_kind_check', sql`${t.kind} IN ('deposit', 'progress', 'final', 'other')`),
    check('invoices_status_check', sql`${t.status} IN ('draft', 'open', 'paid', 'void')`),
    check(
      'invoices_amounts_check',
      sql`${t.subtotalCents} >= 0 AND ${t.taxCents} >= 0 AND ${t.totalCents} >= 0
        AND ${t.amountPaidCents} >= 0 AND ${t.taxRatePercent} BETWEEN 0 AND 100`,
    ),
    check(
      'invoices_issued_check',
      sql`${t.status} = 'draft' OR (${t.number} IS NOT NULL AND ${t.issuedAt} IS NOT NULL)`,
    ),
  ],
);

/** card and us_bank_account come through Stripe; the rest are recorded by hand. */
export const PAYMENT_METHODS = ['card', 'us_bank_account', 'cash', 'check', 'other'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

/**
 * - pending: started online and still clearing (a bank payment takes a few days)
 * - succeeded: the money is in
 * - failed: the online payment did not go through
 * - refunded: given back in full (a part refund shows in `refunded_cents`)
 */
export const PAYMENT_STATUSES = ['pending', 'succeeded', 'failed', 'refunded'] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

/**
 * Money a client paid on an invoice: online through Stripe Checkout (written by webhooks) or
 * recorded by the office (a check, cash). Only succeeded payments count towards the invoice.
 */
export const payments = pgTable(
  'payments',
  {
    id: uuid('id').primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    invoiceId: uuid('invoice_id').notNull(),
    amountCents: integer('amount_cents').notNull(),
    currency: text('currency').notNull(),
    method: text('method').$type<PaymentMethod>().notNull(),
    status: text('status').$type<PaymentStatus>().notNull(),
    /** Check number, "paid at the door", and the like. */
    reference: text('reference'),
    note: text('note'),
    stripeCheckoutSessionId: text('stripe_checkout_session_id'),
    stripePaymentIntentId: text('stripe_payment_intent_id'),
    /** Nechtr's fee on an online payment. */
    platformFeeCents: integer('platform_fee_cents').notNull().default(0),
    refundedCents: integer('refunded_cents').notNull().default(0),
    /** When the money came in (or the online payment started, while pending). */
    receivedAt: timestamptz('received_at').notNull(),
    failureMessage: text('failure_message'),
    ...businessColumns(),
  },
  (t) => [
    foreignKey({
      name: 'payments_invoice_fk',
      columns: [t.companyId, t.invoiceId],
      foreignColumns: [invoices.companyId, invoices.id],
    }),
    uniqueIndex('payments_checkout_session_key').on(t.stripeCheckoutSessionId),
    uniqueIndex('payments_payment_intent_key').on(t.stripePaymentIntentId),
    index('payments_invoice_idx').on(t.invoiceId, t.receivedAt),
    check(
      'payments_method_check',
      sql`${t.method} IN ('card', 'us_bank_account', 'cash', 'check', 'other')`,
    ),
    check(
      'payments_status_check',
      sql`${t.status} IN ('pending', 'succeeded', 'failed', 'refunded')`,
    ),
    check(
      'payments_amounts_check',
      sql`${t.amountCents} > 0 AND ${t.platformFeeCents} >= 0 AND ${t.refundedCents} BETWEEN 0 AND ${t.amountCents}`,
    ),
  ],
);
