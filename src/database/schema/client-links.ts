import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';

import { businessColumns, timestamptz } from './columns.js';
import { companies } from './companies.js';
import { customers } from './customers.js';
import { documents } from './documents.js';
import { invoices } from './payments.js';
import { proposals } from './proposals.js';
import { companyInvites } from './team.js';

/**
 * document: read a PDF; proposal: review a proposal, pick an option and sign or decline it;
 * invoice: see an invoice and pay it online.
 */
export const CLIENT_LINK_PURPOSES = ['document', 'proposal', 'invoice'] as const;
export type ClientLinkPurpose = (typeof CLIENT_LINK_PURPOSES)[number];

/**
 * A link a homeowner opens without signing in. The URL carries a token signed with the server's
 * secret (see client-link-token.ts); this row is what makes it expire, lets the contractor revoke
 * it, and counts the views.
 */
export const clientLinks = pgTable(
  'client_links',
  {
    id: uuid('id').primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    purpose: text('purpose').$type<ClientLinkPurpose>().notNull(),
    /** For a proposal link, the proposal's PDF (and once signed, the signed copy). */
    documentId: uuid('document_id'),
    proposalId: uuid('proposal_id'),
    invoiceId: uuid('invoice_id'),
    customerId: uuid('customer_id'),
    projectId: uuid('project_id'),
    expiresAt: timestamptz('expires_at').notNull(),
    revokedAt: timestamptz('revoked_at'),
    viewCount: integer('view_count').notNull().default(0),
    firstViewedAt: timestamptz('first_viewed_at'),
    lastViewedAt: timestamptz('last_viewed_at'),
    ...businessColumns(),
  },
  (t) => [
    foreignKey({
      name: 'client_links_document_fk',
      columns: [t.companyId, t.documentId],
      foreignColumns: [documents.companyId, documents.id],
    }),
    foreignKey({
      name: 'client_links_proposal_fk',
      columns: [t.companyId, t.proposalId],
      foreignColumns: [proposals.companyId, proposals.id],
    }),
    foreignKey({
      name: 'client_links_invoice_fk',
      columns: [t.companyId, t.invoiceId],
      foreignColumns: [invoices.companyId, invoices.id],
    }),
    foreignKey({
      name: 'client_links_customer_fk',
      columns: [t.companyId, t.customerId],
      foreignColumns: [customers.companyId, customers.id],
    }),
    unique('client_links_company_id_key').on(t.companyId, t.id),
    index('client_links_document_idx').on(t.documentId),
    index('client_links_proposal_idx').on(t.proposalId),
    index('client_links_invoice_idx').on(t.invoiceId),
    check('client_links_purpose_check', sql`${t.purpose} IN ('document', 'proposal', 'invoice')`),
    check(
      'client_links_target_check',
      sql`(${t.purpose} <> 'document' OR ${t.documentId} IS NOT NULL) AND (${t.purpose} <> 'proposal' OR ${t.proposalId} IS NOT NULL)
        AND (${t.purpose} <> 'invoice' OR ${t.invoiceId} IS NOT NULL)`,
    ),
  ],
);

export const MESSAGE_CHANNELS = ['email', 'sms'] as const;
export type MessageChannel = (typeof MESSAGE_CHANNELS)[number];

export const MESSAGE_STATUSES = ['queued', 'sent', 'failed'] as const;
export type MessageStatus = (typeof MESSAGE_STATUSES)[number];

export interface MessageError {
  code: string;
  message: string;
}

/**
 * An email or text the company sent to a client (homeowners don't have the app). Written with
 * its `message.send` job; the worker hands it to the provider and records the provider's id.
 */
export const messages = pgTable(
  'messages',
  {
    id: uuid('id').primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    channel: text('channel').$type<MessageChannel>().notNull(),
    /** Email address or E.164 phone number. */
    recipient: text('recipient').notNull(),
    customerId: uuid('customer_id'),
    projectId: uuid('project_id'),
    clientLinkId: uuid('client_link_id'),
    /** Set on a team invite's email, which goes to a future colleague instead of a client. */
    inviteId: uuid('invite_id'),
    /** Email only. */
    subject: text('subject'),
    body: text('body').notNull(),
    /** Email only: the HTML version of `body`. */
    html: text('html'),
    status: text('status').$type<MessageStatus>().notNull().default('queued'),
    provider: text('provider'),
    providerRef: text('provider_ref'),
    error: jsonb('error').$type<MessageError>(),
    jobId: uuid('job_id'),
    sentAt: timestamptz('sent_at'),
    ...businessColumns(),
  },
  (t) => [
    foreignKey({
      name: 'messages_customer_fk',
      columns: [t.companyId, t.customerId],
      foreignColumns: [customers.companyId, customers.id],
    }),
    foreignKey({
      name: 'messages_client_link_fk',
      columns: [t.companyId, t.clientLinkId],
      foreignColumns: [clientLinks.companyId, clientLinks.id],
    }),
    foreignKey({
      name: 'messages_invite_fk',
      columns: [t.companyId, t.inviteId],
      foreignColumns: [companyInvites.companyId, companyInvites.id],
    }),
    index('messages_invite_idx').on(t.inviteId, t.createdAt),
    index('messages_customer_idx').on(t.customerId, t.createdAt),
    check('messages_channel_check', sql`${t.channel} IN ('email', 'sms')`),
    check('messages_status_check', sql`${t.status} IN ('queued', 'sent', 'failed')`),
    check('messages_email_subject_check', sql`${t.channel} <> 'email' OR ${t.subject} IS NOT NULL`),
  ],
);
