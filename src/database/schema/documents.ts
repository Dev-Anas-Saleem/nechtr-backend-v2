import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  foreignKey,
  index,
  integer,
  pgTable,
  text,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';

import { businessColumns, timestamptz } from './columns.js';
import { companies } from './companies.js';
import { customers } from './customers.js';
import { projects } from './projects.js';

/**
 * Templates the worker can render: project_summary (the design, no prices), proposal (the
 * options and prices a client is asked to sign) and signed_proposal (that PDF with its signature
 * certificate), lighting_plan (the installer plan), invoice and purchase_order (an order to a
 * supplier), handover_pack (what the client keeps after the walkthrough) and service_report (what
 * a service visit found and did).
 */
export const DOCUMENT_KINDS = [
  'project_summary',
  'proposal',
  'signed_proposal',
  'lighting_plan',
  'invoice',
  'purchase_order',
  'handover_pack',
  'service_report',
] as const;
export type DocumentKind = (typeof DOCUMENT_KINDS)[number];

export const DOCUMENT_STATUSES = ['pending', 'ready', 'failed'] as const;
export type DocumentStatus = (typeof DOCUMENT_STATUSES)[number];

/**
 * A branded PDF the worker made from a template and stored in object storage. Never changed once
 * ready: a new version of a document is a new row, so what a client saw (and later signed) stays
 * exactly as it was, proven by its SHA-256.
 */
export const documents = pgTable(
  'documents',
  {
    id: uuid('id').primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    projectId: uuid('project_id'),
    /** Who it is for; copied from the project's property when the document is made. */
    customerId: uuid('customer_id'),
    kind: text('kind').$type<DocumentKind>().notNull(),
    title: text('title').notNull(),
    status: text('status').$type<DocumentStatus>().notNull().default('pending'),
    storageKey: text('storage_key').notNull(),
    byteSize: bigint('byte_size', { mode: 'number' }),
    pageCount: integer('page_count'),
    /** Hex SHA-256 of the stored PDF. */
    sha256: text('sha256'),
    jobId: uuid('job_id'),
    renderedAt: timestamptz('rendered_at'),
    ...businessColumns(),
    deletedAt: timestamptz('deleted_at'),
  },
  (t) => [
    foreignKey({
      name: 'documents_project_fk',
      columns: [t.companyId, t.projectId],
      foreignColumns: [projects.companyId, projects.id],
    }),
    foreignKey({
      name: 'documents_customer_fk',
      columns: [t.companyId, t.customerId],
      foreignColumns: [customers.companyId, customers.id],
    }),
    unique('documents_company_id_key').on(t.companyId, t.id),
    unique('documents_storage_key_key').on(t.storageKey),
    index('documents_project_idx')
      .on(t.projectId, t.createdAt)
      .where(sql`${t.deletedAt} IS NULL`),
    check(
      'documents_kind_check',
      sql`${t.kind} IN ('project_summary', 'proposal', 'signed_proposal', 'lighting_plan', 'invoice', 'purchase_order', 'handover_pack', 'service_report')`,
    ),
    check('documents_status_check', sql`${t.status} IN ('pending', 'ready', 'failed')`),
  ],
);
