import { index, pgTable, text, unique, uuid } from 'drizzle-orm/pg-core';

import { fixtures } from './catalog.js';
import { businessColumns } from './columns.js';
import { companies } from './companies.js';

/**
 * A company's own name for a catalog fixture ("the big brass one"). Matching a spoken or typed
 * parts list checks these first. `phrase` is stored normalized (see common/phrase.ts), so the
 * same words always hit the same row.
 */
export const companyNicknames = pgTable(
  'company_nicknames',
  {
    id: uuid('id').primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    phrase: text('phrase').notNull(),
    fixtureId: uuid('fixture_id')
      .notNull()
      .references(() => fixtures.id),
    ...businessColumns(),
  },
  (t) => [
    unique('company_nicknames_phrase_key').on(t.companyId, t.phrase),
    index('company_nicknames_fixture_idx').on(t.fixtureId),
  ],
);
