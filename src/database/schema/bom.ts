import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  doublePrecision,
  index,
  integer,
  pgTable,
  text,
  unique,
  uuid,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';

import { accessories, fixtures, type FixtureType } from './catalog.js';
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

/**
 * How a bundle rule turns fixtures into accessories:
 * - per_fixture: `quantity` for each matching fixture (1 connector each, 25 ft of wire each)
 * - per_group: `quantity` for every `group_size` matching fixtures, rounded up (1 hub per 6)
 * - per_watts: enough of the accessory to carry the matching fixtures' total watts, loading each
 *   to `load_factor` of its `capacity_w` (transformers at 80%)
 */
export const BUNDLE_RULE_MODES = ['per_fixture', 'per_group', 'per_watts'] as const;
export type BundleRuleMode = (typeof BUNDLE_RULE_MODES)[number];

/**
 * Rules that add accessories to a BOM. Rows with no company are Nechtr's defaults, visible to
 * every company and edited only by staff. A company adds its own, and can switch a default off or
 * change it by adding a rule that `replaces_rule_id` it.
 *
 * A rule applies to one fixture (`fixture_id`), one fixture type (`fixture_type`), or, with
 * neither, every fixture.
 */
export const bundleRules = pgTable(
  'bundle_rules',
  {
    id: uuid('id').primaryKey(),
    companyId: uuid('company_id').references(() => companies.id),
    name: text('name').notNull(),
    fixtureId: uuid('fixture_id').references(() => fixtures.id),
    fixtureType: text('fixture_type').$type<FixtureType>(),
    accessoryId: uuid('accessory_id')
      .notNull()
      .references(() => accessories.id),
    mode: text('mode').$type<BundleRuleMode>().notNull(),
    quantity: doublePrecision('quantity').notNull().default(1),
    groupSize: integer('group_size'),
    loadFactor: doublePrecision('load_factor'),
    replacesRuleId: uuid('replaces_rule_id').references((): AnyPgColumn => bundleRules.id),
    active: boolean('active').notNull().default(true),
    ...businessColumns(),
  },
  (t) => [
    index('bundle_rules_company_idx').on(t.companyId),
    check('bundle_rules_mode_check', sql`${t.mode} IN ('per_fixture', 'per_group', 'per_watts')`),
    check(
      'bundle_rules_fixture_type_check',
      sql`${t.fixtureType} IS NULL OR ${t.fixtureType} IN ('path', 'spot', 'flood', 'well', 'wall_wash', 'downlight', 'step', 'hardscape', 'bollard', 'underwater', 'string')`,
    ),
    check('bundle_rules_target_check', sql`${t.fixtureId} IS NULL OR ${t.fixtureType} IS NULL`),
    check(
      'bundle_rules_values_check',
      sql`${t.quantity} > 0
        AND (${t.mode} <> 'per_group' OR ${t.groupSize} > 0)
        AND (${t.mode} <> 'per_watts' OR (${t.loadFactor} > 0 AND ${t.loadFactor} <= 1))`,
    ),
    check(
      'bundle_rules_replaces_check',
      sql`${t.replacesRuleId} IS NULL OR ${t.companyId} IS NOT NULL`,
    ),
  ],
);
