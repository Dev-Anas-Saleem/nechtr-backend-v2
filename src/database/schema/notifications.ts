import { sql } from 'drizzle-orm';
import { check, index, jsonb, pgTable, text, unique, uuid } from 'drizzle-orm/pg-core';

import { timestamptz } from './columns.js';
import { companies } from './companies.js';
import { users } from './identity.js';

/**
 * In-app notifications for one user in one company (feature 9: "your render is ready"). The same
 * message is pushed to the user's devices; `pushed_at` records that it was.
 */
export const notifications = pgTable(
  'notifications',
  {
    id: uuid('id').primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    /** The finished job this is about; unique so a retried notify job never duplicates it. */
    jobId: uuid('job_id'),
    type: text('type').notNull(),
    title: text('title').notNull(),
    body: text('body').notNull(),
    /** What the app needs to open the right screen, e.g. { projectId, renderId }. */
    data: jsonb('data').$type<Record<string, string>>().notNull().default({}),
    readAt: timestamptz('read_at'),
    pushedAt: timestamptz('pushed_at'),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (t) => [
    unique('notifications_job_key').on(t.jobId),
    index('notifications_user_idx').on(t.userId, t.companyId, t.createdAt.desc()),
  ],
);

export const DEVICE_PLATFORMS = ['ios', 'android', 'web'] as const;
export type DevicePlatform = (typeof DEVICE_PLATFORMS)[number];

/** Firebase Cloud Messaging registration tokens of a user's devices. Not per company. */
export const deviceTokens = pgTable(
  'device_tokens',
  {
    id: uuid('id').primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    token: text('token').notNull(),
    platform: text('platform').$type<DevicePlatform>().notNull(),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    lastSeenAt: timestamptz('last_seen_at').notNull().defaultNow(),
  },
  (t) => [
    unique('device_tokens_token_key').on(t.token),
    index('device_tokens_user_idx').on(t.userId),
    check('device_tokens_platform_check', sql`${t.platform} IN ('ios', 'android', 'web')`),
  ],
);
