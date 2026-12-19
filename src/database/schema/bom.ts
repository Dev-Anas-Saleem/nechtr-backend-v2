import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  doublePrecision,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  unique,
  uuid,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';

import { accessories, fixtures, type FixtureType } from './catalog.js';
import { businessColumns, timestamptz } from './columns.js';
import { companies } from './companies.js';
import { projects } from './projects.js';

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

/**
 * A bill of materials for a project: what to order. A project can have several (options for the
 * client, or phases of the install).
 */
export const boms = pgTable(
  'boms',
  {
    id: uuid('id').primaryKey(),
    companyId: uuid('company_id').notNull(),
    projectId: uuid('project_id').notNull(),
    name: text('name').notNull(),
    notes: text('notes'),
    /** When fixture lines were last copied from the project's design. */
    designSyncedAt: timestamptz('design_synced_at'),
    ...businessColumns(),
  },
  (t) => [
    foreignKey({
      name: 'boms_project_fk',
      columns: [t.companyId, t.projectId],
      foreignColumns: [projects.companyId, projects.id],
    }),
    unique('boms_company_id_key').on(t.companyId, t.id),
    index('boms_project_idx').on(t.projectId, t.createdAt),
  ],
);

export const BOM_ITEM_TYPES = ['fixture', 'accessory', 'custom'] as const;
export type BomItemType = (typeof BOM_ITEM_TYPES)[number];

/**
 * Where a line came from:
 * - design: counted from fixtures placed on the project's scenes; replaced on each design sync
 * - bundle: added by a bundle rule; recomputed whenever fixture lines change
 * - voice: confirmed from a spoken parts list
 * - manual: added or overridden by hand. A manual line with a `rule_id` overrides that rule.
 * - survey: cable and transformers from the site survey's wiring; replaced on each survey sync.
 *   While a BOM has any, bundle rules for wire and transformers are skipped.
 */
export const BOM_LINE_SOURCES = ['design', 'bundle', 'voice', 'manual', 'survey'] as const;
export type BomLineSource = (typeof BOM_LINE_SOURCES)[number];

export const bomLines = pgTable(
  'bom_lines',
  {
    id: uuid('id').primaryKey(),
    companyId: uuid('company_id').notNull(),
    bomId: uuid('bom_id').notNull(),
    itemType: text('item_type').$type<BomItemType>().notNull(),
    fixtureId: uuid('fixture_id').references(() => fixtures.id),
    accessoryId: uuid('accessory_id').references(() => accessories.id),
    /** What a custom line is ("trenching, 40 ft"). */
    description: text('description'),
    quantity: integer('quantity').notNull(),
    source: text('source').$type<BomLineSource>().notNull(),
    /** The bundle rule behind a bundle line, or the rule a manual line overrides. */
    ruleId: uuid('rule_id'),
    /** Why a bundle line has this quantity ("1 per fixture × 12 fixtures"). */
    explanation: text('explanation'),
    notes: text('notes'),
    ...businessColumns(),
  },
  (t) => [
    foreignKey({
      name: 'bom_lines_bom_fk',
      columns: [t.companyId, t.bomId],
      foreignColumns: [boms.companyId, boms.id],
    }).onDelete('cascade'),
    index('bom_lines_bom_idx').on(t.bomId),
    check('bom_lines_item_type_check', sql`${t.itemType} IN ('fixture', 'accessory', 'custom')`),
    check(
      'bom_lines_source_check',
      sql`${t.source} IN ('design', 'bundle', 'voice', 'manual', 'survey')`,
    ),
    check(
      'bom_lines_item_check',
      sql`(${t.itemType} = 'fixture' AND ${t.fixtureId} IS NOT NULL AND ${t.accessoryId} IS NULL)
        OR (${t.itemType} = 'accessory' AND ${t.accessoryId} IS NOT NULL AND ${t.fixtureId} IS NULL)
        OR (${t.itemType} = 'custom' AND ${t.description} IS NOT NULL AND ${t.fixtureId} IS NULL AND ${t.accessoryId} IS NULL)`,
    ),
    check('bom_lines_quantity_check', sql`${t.quantity} >= 0`),
  ],
);

/** A catalog fixture the matcher offered for a spoken item. */
export interface VoiceMatch {
  fixtureId: string;
  score: number;
  confidence: 'high' | 'medium' | 'low';
  reason: 'nickname' | 'alias' | 'model' | 'name';
}

/** One item of a spoken parts list after parsing and matching. */
export interface VoiceItem {
  index: number;
  raw: string;
  quantity: number;
  phrase: string;
  matches: VoiceMatch[];
}

export const VOICE_CAPTURE_STATUSES = ['parsing', 'ready', 'applied', 'failed'] as const;
export type VoiceCaptureStatus = (typeof VOICE_CAPTURE_STATUSES)[number];

/**
 * A spoken parts list for a BOM. The app does speech-to-text on the phone and sends the
 * transcript; a `bom.voice_parse` job splits it into items and matches them; the contractor then
 * confirms which lines to add.
 */
export const voiceCaptures = pgTable(
  'voice_captures',
  {
    id: uuid('id').primaryKey(),
    companyId: uuid('company_id').notNull(),
    projectId: uuid('project_id').notNull(),
    bomId: uuid('bom_id').notNull(),
    transcript: text('transcript').notNull(),
    status: text('status').$type<VoiceCaptureStatus>().notNull().default('parsing'),
    /** `rules` or `anthropic`: what split the transcript. */
    parser: text('parser'),
    items: jsonb('items').$type<VoiceItem[]>().notNull().default([]),
    jobId: uuid('job_id'),
    appliedAt: timestamptz('applied_at'),
    ...businessColumns(),
  },
  (t) => [
    foreignKey({
      name: 'voice_captures_bom_fk',
      columns: [t.companyId, t.bomId],
      foreignColumns: [boms.companyId, boms.id],
    }).onDelete('cascade'),
    index('voice_captures_bom_idx').on(t.bomId, t.createdAt),
    unique('voice_captures_job_key').on(t.jobId),
    check(
      'voice_captures_status_check',
      sql`${t.status} IN ('parsing', 'ready', 'applied', 'failed')`,
    ),
  ],
);
