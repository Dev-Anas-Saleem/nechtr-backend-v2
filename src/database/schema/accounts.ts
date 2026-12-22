import { sql } from 'drizzle-orm';
import { check, index, integer, jsonb, pgTable, text, unique, uuid } from 'drizzle-orm/pg-core';

import { timestamptz } from './columns.js';
import { companies } from './companies.js';
import { users } from './identity.js';

/** A company that closed together with an account, for the confirmation email. */
export interface ClosedCompanySummary {
  name: string;
  eraseAfter: string;
}

/** Things of an erased company that live outside the database. */
export interface ClosureCleanup {
  stripeCustomerId: string | null;
  avatarIds: string[];
}

/**
 * One deleted account. Nechtr's own data is erased in the transaction that writes this row; the
 * worker then deletes the Firebase sign-in and sends the confirmation. The personal columns are
 * only there for those two steps and are blanked when `completed_at` is set, which leaves proof
 * that the request was carried out and nothing about the person. Platform data: system role only.
 */
export const accountDeletions = pgTable(
  'account_deletions',
  {
    id: uuid('id').primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    /** Where it was asked for: inside the app, or on the public web page. */
    source: text('source').$type<'app' | 'web'>().notNull(),
    firebaseUid: text('firebase_uid'),
    email: text('email'),
    closedCompanies: jsonb('closed_companies')
      .$type<ClosedCompanySummary[]>()
      .notNull()
      .default([]),
    /** HeyGen avatars of the person, which staff delete in HeyGen. */
    avatarIds: jsonb('avatar_ids').$type<string[]>().notNull().default([]),
    requestedAt: timestamptz('requested_at').notNull().defaultNow(),
    signInDeletedAt: timestamptz('sign_in_deleted_at'),
    completedAt: timestamptz('completed_at'),
    attempts: integer('attempts').notNull().default(0),
    nextAttemptAt: timestamptz('next_attempt_at').notNull().defaultNow(),
    lastError: text('last_error'),
  },
  (t) => [
    unique('account_deletions_user_key').on(t.userId),
    index('account_deletions_uid_idx').on(t.firebaseUid),
    index('account_deletions_due_idx')
      .on(t.nextAttemptAt)
      .where(sql`${t.completedAt} IS NULL`),
    check('account_deletions_source_check', sql`${t.source} IN ('app', 'web')`),
  ],
);

/**
 * A closed company (`companies.deleted_at` is set too). Nobody can use it from that moment; the
 * worker cancels its Nechtr subscription and tells the other members, and erases everything it
 * holds once `erase_after` has passed. Until then Nechtr staff can restore it, which removes this
 * row. Kept after erasing as proof. Platform data: system role only.
 */
export const companyClosures = pgTable(
  'company_closures',
  {
    companyId: uuid('company_id')
      .primaryKey()
      .references(() => companies.id),
    closedBy: uuid('closed_by').notNull(),
    closedAt: timestamptz('closed_at').notNull().defaultNow(),
    eraseAfter: timestamptz('erase_after').notNull(),
    /** Subscription cancelled, CompanyCam disconnected and the other members told. */
    processedAt: timestamptz('processed_at'),
    /** The database rows are gone. No way back from here. */
    erasedAt: timestamptz('erased_at'),
    /** What is left to delete elsewhere after the rows are gone; null again once it is done. */
    cleanup: jsonb('cleanup').$type<ClosureCleanup>(),
    /** Files, Stripe customer and avatars are dealt with too. */
    completedAt: timestamptz('completed_at'),
    attempts: integer('attempts').notNull().default(0),
    nextAttemptAt: timestamptz('next_attempt_at').notNull().defaultNow(),
    lastError: text('last_error'),
  },
  (t) => [
    index('company_closures_due_idx')
      .on(t.nextAttemptAt)
      .where(sql`${t.completedAt} IS NULL`),
  ],
);
