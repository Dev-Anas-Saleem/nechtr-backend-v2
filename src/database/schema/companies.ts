import { sql } from 'drizzle-orm';
import { check, index, jsonb, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

import { businessColumns, timestamptz } from './columns.js';
import { users } from './identity.js';

/** A contractor company: the tenant. Every business row hangs off one. */
export const companies = pgTable('companies', {
  id: uuid('id').primaryKey(),
  name: text('name').notNull(),
  settings: jsonb('settings').$type<Record<string, unknown>>().notNull().default({}),
  branding: jsonb('branding').$type<Record<string, unknown>>().notNull().default({}),
  ...businessColumns(),
  deletedAt: timestamptz('deleted_at'),
});

export const companyMemberships = pgTable(
  'company_memberships',
  {
    id: uuid('id').primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    role: text('role').notNull(),
    status: text('status').notNull().default('active'),
    ...businessColumns(),
  },
  (t) => [
    uniqueIndex('company_memberships_company_user_key').on(t.companyId, t.userId),
    index('company_memberships_user_idx').on(t.userId),
    check(
      'company_memberships_role_check',
      sql`${t.role} IN ('owner', 'admin', 'designer', 'sales', 'viewer', 'installer')`,
    ),
    check('company_memberships_status_check', sql`${t.status} IN ('active', 'invited', 'removed')`),
  ],
);
