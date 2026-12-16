import { index, jsonb, pgTable, primaryKey, text, uuid } from 'drizzle-orm/pg-core';

import { timestamptz } from './columns.js';

export type AuditChanges = Record<string, { from: unknown; to: unknown }>;

/**
 * Append-only history of every write. Range-partitioned by month on occurred_at (see the
 * migration; Drizzle does not model partitioning). The app role may INSERT and SELECT only.
 */
export const auditEvents = pgTable(
  'audit_events',
  {
    id: uuid('id').notNull(),
    occurredAt: timestamptz('occurred_at').notNull().defaultNow(),
    /** Null only for platform-level events with no company (written by the system role). */
    companyId: uuid('company_id'),
    actorType: text('actor_type').notNull(),
    actorUserId: uuid('actor_user_id'),
    action: text('action').notNull(),
    targetType: text('target_type').notNull(),
    targetId: uuid('target_id'),
    projectId: uuid('project_id'),
    requestId: text('request_id'),
    changes: jsonb('changes').$type<AuditChanges>(),
    metadata: jsonb('metadata').$type<Record<string, unknown>>(),
  },
  (t) => [
    primaryKey({ columns: [t.id, t.occurredAt] }),
    index('audit_events_company_time_idx').on(t.companyId, t.occurredAt),
    index('audit_events_target_idx').on(t.companyId, t.targetType, t.targetId),
    index('audit_events_project_idx').on(t.projectId, t.occurredAt),
  ],
);
