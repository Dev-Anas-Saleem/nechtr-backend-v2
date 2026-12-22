import { sql } from 'drizzle-orm';
import { check, index, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

import { timestamptz } from './columns.js';

/** People. Linked to Firebase Auth by uid. Not owned by a company: a user can join several. */
export const users = pgTable(
  'users',
  {
    id: uuid('id').primaryKey(),
    firebaseUid: text('firebase_uid').notNull(),
    email: text('email'),
    displayName: text('display_name'),
    /** Nechtr staff only: super_admin, support or catalog_editor. Null for contractors. */
    platformRole: text('platform_role'),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    updatedAt: timestamptz('updated_at').notNull().defaultNow(),
    /**
     * Set when the person deleted their account. The row stays, with everything personal blanked,
     * so records that say who did something still point at someone ("a deleted user").
     */
    deletedAt: timestamptz('deleted_at'),
  },
  (t) => [
    uniqueIndex('users_firebase_uid_key').on(t.firebaseUid),
    index('users_email_idx').on(sql`lower(${t.email})`),
    check(
      'users_platform_role_check',
      sql`${t.platformRole} IS NULL OR ${t.platformRole} IN ('super_admin', 'support', 'catalog_editor')`,
    ),
  ],
);
