import { sql } from 'drizzle-orm';
import {
  check,
  doublePrecision,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  unique,
  uuid,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';

import { clientLinks } from './client-links.js';
import { businessColumns, timestamptz } from './columns.js';
import { companies } from './companies.js';
import { customers } from './customers.js';
import { documents } from './documents.js';
import { projects } from './projects.js';

/**
 * - draft: being written; the only state that can be edited or deleted
 * - sent: frozen and with the client, who can sign or decline it until it expires
 * - signed: the client chose an option and signed; final
 * - declined: the client said no; final (revise it to try again)
 * - withdrawn: the contractor took it back, or replaced it with a revision; final
 *
 * "Expired" is not stored: a sent proposal past `valid_until` shows as expired.
 */
export const PROPOSAL_STATUSES = ['draft', 'sent', 'signed', 'declined', 'withdrawn'] as const;
export type ProposalStatus = (typeof PROPOSAL_STATUSES)[number];

/** What the company's pricing settings were when the proposal was sent. */
export interface ProposalPricingSnapshot {
  laborRateCents: number;
  markupPercent: number;
  taxRatePercent: number;
  taxLabor: boolean;
  depositPercent: number;
}

/**
 * A priced offer to a client with one to four options (good, better, best). Edited as a draft,
 * frozen when sent: prices and items are copied onto the options, so a later change to the BOM,
 * the catalog or the company's rates never changes what the client saw or signed.
 */
export const proposals = pgTable(
  'proposals',
  {
    id: uuid('id').primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    projectId: uuid('project_id').notNull(),
    /** Who it is for; taken from the project's property, refreshed when sent. */
    customerId: uuid('customer_id'),
    /** Per company, from 1001, for the client and the office to refer to. */
    number: integer('number').notNull(),
    title: text('title').notNull(),
    /** A note to the client at the top. */
    intro: text('intro'),
    terms: text('terms'),
    /** How long the client has to sign once it is sent. */
    validDays: integer('valid_days').notNull(),
    status: text('status').$type<ProposalStatus>().notNull().default('draft'),
    /** The option to highlight to the client. */
    recommendedOptionId: uuid('recommended_option_id'),
    /** The proposal this one replaced. */
    revisionOf: uuid('revision_of').references((): AnyPgColumn => proposals.id),
    currency: text('currency').notNull().default('USD'),
    /** Set when sent. */
    pricing: jsonb('pricing').$type<ProposalPricingSnapshot>(),
    sentAt: timestamptz('sent_at'),
    sentBy: uuid('sent_by'),
    validUntil: timestamptz('valid_until'),
    /** The PDF the client was sent, and the copy with the signature certificate. */
    documentId: uuid('document_id'),
    signedDocumentId: uuid('signed_document_id'),
    acceptedOptionId: uuid('accepted_option_id'),
    signedAt: timestamptz('signed_at'),
    declinedAt: timestamptz('declined_at'),
    declineReason: text('decline_reason'),
    withdrawnAt: timestamptz('withdrawn_at'),
    ...businessColumns(),
  },
  (t) => [
    foreignKey({
      name: 'proposals_project_fk',
      columns: [t.companyId, t.projectId],
      foreignColumns: [projects.companyId, projects.id],
    }),
    foreignKey({
      name: 'proposals_customer_fk',
      columns: [t.companyId, t.customerId],
      foreignColumns: [customers.companyId, customers.id],
    }),
    foreignKey({
      name: 'proposals_document_fk',
      columns: [t.companyId, t.documentId],
      foreignColumns: [documents.companyId, documents.id],
    }),
    foreignKey({
      name: 'proposals_signed_document_fk',
      columns: [t.companyId, t.signedDocumentId],
      foreignColumns: [documents.companyId, documents.id],
    }),
    unique('proposals_company_id_key').on(t.companyId, t.id),
    unique('proposals_number_key').on(t.companyId, t.number),
    index('proposals_project_idx').on(t.projectId, t.createdAt),
    check(
      'proposals_status_check',
      sql`${t.status} IN ('draft', 'sent', 'signed', 'declined', 'withdrawn')`,
    ),
    check('proposals_valid_days_check', sql`${t.validDays} BETWEEN 1 AND 365`),
    check(
      'proposals_sent_check',
      sql`${t.status} = 'draft' OR (${t.sentAt} IS NOT NULL AND ${t.validUntil} IS NOT NULL AND ${t.pricing} IS NOT NULL)`,
    ),
    check(
      'proposals_signed_check',
      sql`${t.status} <> 'signed' OR (${t.signedAt} IS NOT NULL AND ${t.acceptedOptionId} IS NOT NULL)`,
    ),
  ],
);

/** One line a client sees under an option, copied from the BOM when the proposal is sent. */
export interface ProposalItem {
  name: string;
  /** Brand and model, or empty for custom lines. */
  detail: string | null;
  quantity: number;
  unit: string;
}

/** The option's price as sent (see companies/pricing.ts). */
export interface ProposalPrice {
  materialCostCents: number;
  markupCents: number;
  materialsCents: number;
  laborCents: number;
  subtotalCents: number;
  discountCents: number;
  taxCents: number;
  totalCents: number;
  depositCents: number;
}

/**
 * One choice in a proposal. Its materials come from a BOM of the project (at the best supplier
 * price) or a cost typed in by hand; labor and discount are its own. `items` and `price` are
 * empty while the proposal is a draft (computed live) and frozen when it is sent.
 */
export const proposalOptions = pgTable(
  'proposal_options',
  {
    id: uuid('id').primaryKey(),
    companyId: uuid('company_id').notNull(),
    proposalId: uuid('proposal_id').notNull(),
    position: integer('position').notNull().default(0),
    name: text('name').notNull(),
    description: text('description'),
    /** A BOM of the same project. No foreign key: deleting a BOM must not touch sent proposals. */
    bomId: uuid('bom_id'),
    /** What the materials cost the contractor, when typed in rather than priced from the BOM. */
    materialCostCents: integer('material_cost_cents'),
    laborHours: doublePrecision('labor_hours').notNull().default(0),
    discountCents: integer('discount_cents').notNull().default(0),
    items: jsonb('items').$type<ProposalItem[]>(),
    price: jsonb('price').$type<ProposalPrice>(),
    ...businessColumns(),
  },
  (t) => [
    foreignKey({
      name: 'proposal_options_proposal_fk',
      columns: [t.companyId, t.proposalId],
      foreignColumns: [proposals.companyId, proposals.id],
    }).onDelete('cascade'),
    unique('proposal_options_company_id_key').on(t.companyId, t.id),
    index('proposal_options_proposal_idx').on(t.proposalId, t.position),
    check(
      'proposal_options_values_check',
      sql`${t.laborHours} >= 0 AND ${t.discountCents} >= 0 AND (${t.materialCostCents} IS NULL OR ${t.materialCostCents} >= 0)`,
    ),
  ],
);

export const SIGNATURE_METHODS = ['typed', 'drawn'] as const;
export type SignatureMethod = (typeof SIGNATURE_METHODS)[number];

/**
 * The evidence of an electronic signature: who signed, what they agreed to, the exact document
 * (its SHA-256), the option and price they chose, and where they signed from. One per proposal,
 * written once and never changed: the app role may only insert and read it.
 */
export const proposalSignatures = pgTable(
  'proposal_signatures',
  {
    id: uuid('id').primaryKey(),
    companyId: uuid('company_id').notNull(),
    proposalId: uuid('proposal_id').notNull(),
    optionId: uuid('option_id').notNull(),
    /** The link they signed through: it was sent to them, which is how we know who they are. */
    clientLinkId: uuid('client_link_id').notNull(),
    signerName: text('signer_name').notNull(),
    signerEmail: text('signer_email'),
    method: text('method').$type<SignatureMethod>().notNull(),
    /** Base64 PNG of a drawn signature. */
    signaturePng: text('signature_png'),
    /** The words they agreed to, exactly as shown. */
    consentText: text('consent_text').notNull(),
    documentId: uuid('document_id').notNull(),
    documentSha256: text('document_sha256').notNull(),
    optionName: text('option_name').notNull(),
    totalCents: integer('total_cents').notNull(),
    depositCents: integer('deposit_cents').notNull(),
    currency: text('currency').notNull(),
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    signedAt: timestamptz('signed_at').notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: 'proposal_signatures_proposal_fk',
      columns: [t.companyId, t.proposalId],
      foreignColumns: [proposals.companyId, proposals.id],
    }),
    foreignKey({
      name: 'proposal_signatures_option_fk',
      columns: [t.companyId, t.optionId],
      foreignColumns: [proposalOptions.companyId, proposalOptions.id],
    }),
    foreignKey({
      name: 'proposal_signatures_client_link_fk',
      columns: [t.companyId, t.clientLinkId],
      foreignColumns: [clientLinks.companyId, clientLinks.id],
    }),
    foreignKey({
      name: 'proposal_signatures_document_fk',
      columns: [t.companyId, t.documentId],
      foreignColumns: [documents.companyId, documents.id],
    }),
    unique('proposal_signatures_proposal_key').on(t.proposalId),
    check('proposal_signatures_method_check', sql`${t.method} IN ('typed', 'drawn')`),
    check(
      'proposal_signatures_drawn_check',
      sql`${t.method} <> 'drawn' OR ${t.signaturePng} IS NOT NULL`,
    ),
  ],
);
