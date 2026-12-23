import { sql } from 'drizzle-orm';
import { check, index, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

import { timestamptz } from './columns.js';
import { users } from './identity.js';

/** What a person can allow, one by one. Each sends something to an outside AI service. */
export const AI_FEATURES = [
  'night_render',
  'motion_video',
  'presenter_video',
  'voice_list',
] as const;
export type AiFeature = (typeof AI_FEATURES)[number];

/**
 * A person's permission to send data to the outside AI services behind one feature. Not per
 * company: it is the person who agrees. A row is one "yes" and is never reused, so the table is
 * also the record of who agreed to which wording and when they took it back.
 */
export const aiPermissions = pgTable(
  'ai_permissions',
  {
    id: uuid('id').primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    feature: text('feature').$type<AiFeature>().notNull(),
    /** The wording and recipients they were shown. See ai-disclosures.ts. */
    disclosureVersion: text('disclosure_version').notNull(),
    allowedAt: timestamptz('allowed_at').notNull().defaultNow(),
    /** Taken back by the person, or replaced by a "yes" to newer wording. */
    withdrawnAt: timestamptz('withdrawn_at'),
  },
  (t) => [
    uniqueIndex('ai_permissions_active_key')
      .on(t.userId, t.feature)
      .where(sql`${t.withdrawnAt} IS NULL`),
    index('ai_permissions_user_idx').on(t.userId, t.allowedAt.desc()),
    check(
      'ai_permissions_feature_check',
      sql`${t.feature} IN ('night_render', 'motion_video', 'presenter_video', 'voice_list')`,
    ),
  ],
);
