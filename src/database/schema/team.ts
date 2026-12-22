import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  pgTable,
  text,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import { businessColumns, timestamptz } from './columns.js';
import { companies } from './companies.js';

/**
 * An invitation to join a company with a role. The emailed link carries a token signed with the
 * server's secret (see team/invite-token.ts). An invite is open until it is accepted, declined
 * or revoked, or its time runs out. Accepting makes (or reactivates) the company_memberships row.
 */
export const companyInvites = pgTable(
  'company_invites',
  {
    id: uuid('id').primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    /** Lower case. */
    email: text('email').notNull(),
    /** Never owner: an owner is made by promoting a member. */
    role: text('role').notNull(),
    expiresAt: timestamptz('expires_at').notNull(),
    lastSentAt: timestamptz('last_sent_at').notNull().defaultNow(),
    sendCount: integer('send_count').notNull().default(1),
    acceptedAt: timestamptz('accepted_at'),
    acceptedBy: uuid('accepted_by'),
    declinedAt: timestamptz('declined_at'),
    revokedAt: timestamptz('revoked_at'),
    ...businessColumns(),
  },
  (t) => [
    unique('company_invites_company_id_key').on(t.companyId, t.id),
    uniqueIndex('company_invites_open_email_key')
      .on(t.companyId, t.email)
      .where(sql`${t.acceptedAt} IS NULL AND ${t.declinedAt} IS NULL AND ${t.revokedAt} IS NULL`),
    index('company_invites_email_idx').on(t.email),
    check('company_invites_email_check', sql`${t.email} = lower(${t.email})`),
    check(
      'company_invites_role_check',
      sql`${t.role} IN ('admin', 'designer', 'sales', 'viewer', 'installer')`,
    ),
  ],
);
