import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import { timestamptz } from './columns.js';
import { companies } from './companies.js';

export const JOB_STATUSES = [
  'queued',
  'running',
  'waiting_provider',
  'finalizing',
  'succeeded',
  'failed',
  'cancelled',
] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];
export const ACTIVE_JOB_STATUSES = ['queued', 'running', 'waiting_provider', 'finalizing'] as const;

export interface JobError {
  code: string;
  message: string;
  retryable?: boolean;
}

/**
 * Durable record of every async job (renders, videos, voice, imports, notifications). This table
 * is the source of truth; Redis only delivers work. Every job ends succeeded, failed or cancelled.
 */
export const jobs = pgTable(
  'jobs',
  {
    id: uuid('id').primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    type: text('type').notNull(),
    queue: text('queue').notNull(),
    status: text('status').$type<JobStatus>().notNull().default('queued'),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull().default({}),
    result: jsonb('result').$type<Record<string, unknown>>(),
    error: jsonb('error').$type<JobError>(),
    attempts: integer('attempts').notNull().default(0),
    maxAttempts: integer('max_attempts').notNull().default(3),
    idempotencyKey: text('idempotency_key'),
    requestedBy: uuid('requested_by'),
    provider: text('provider'),
    providerRef: text('provider_ref'),
    providerRequest: jsonb('provider_request'),
    providerResponse: jsonb('provider_response'),
    costMicroUsd: bigint('cost_micro_usd', { mode: 'number' }),
    deadlineAt: timestamptz('deadline_at').notNull(),
    startedAt: timestamptz('started_at'),
    finishedAt: timestamptz('finished_at'),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    updatedAt: timestamptz('updated_at').notNull().defaultNow(),
    version: integer('version').notNull().default(1),
  },
  (t) => [
    uniqueIndex('jobs_company_idempotency_key')
      .on(t.companyId, t.idempotencyKey)
      .where(sql`${t.idempotencyKey} IS NOT NULL`),
    index('jobs_company_created_idx').on(t.companyId, t.createdAt),
    index('jobs_active_idx')
      .on(t.status, t.updatedAt)
      .where(sql`${t.status} IN ('queued', 'running', 'waiting_provider', 'finalizing')`),
    check(
      'jobs_status_check',
      sql`${t.status} IN ('queued', 'running', 'waiting_provider', 'finalizing', 'succeeded', 'failed', 'cancelled')`,
    ),
  ],
);

/**
 * Transactional outbox. Rows are written in the same transaction as the change they announce,
 * then a relay in the worker publishes them (today: job dispatch to BullMQ) and marks them sent.
 */
export const outbox = pgTable(
  'outbox',
  {
    id: uuid('id').primaryKey(),
    companyId: uuid('company_id'),
    topic: text('topic').notNull(),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
    availableAt: timestamptz('available_at').notNull().defaultNow(),
    publishedAt: timestamptz('published_at'),
    attempts: integer('attempts').notNull().default(0),
    lastError: text('last_error'),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (t) => [
    index('outbox_pending_idx')
      .on(t.availableAt)
      .where(sql`${t.publishedAt} IS NULL`),
  ],
);
