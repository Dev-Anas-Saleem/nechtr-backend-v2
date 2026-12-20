import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  doublePrecision,
  foreignKey,
  index,
  integer,
  pgTable,
  text,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';

import { accessories, fixtures } from './catalog.js';
import { businessColumns, timestamptz } from './columns.js';
import { mediaAssets } from './media.js';
import { projects } from './projects.js';

/**
 * - in_progress: being filled in on site
 * - completed: the visit is done; still editable, and editing does not reopen it
 */
export const SURVEY_STATUSES = ['in_progress', 'completed'] as const;
export type SurveyStatus = (typeof SURVEY_STATUSES)[number];

export const SOIL_TYPES = ['loam', 'clay', 'sand', 'rock', 'mixed'] as const;
export type SoilType = (typeof SOIL_TYPES)[number];

/**
 * What the contractor recorded on the site visit, one per project: the ground, what is in the
 * way, and notes. Measurements, power sources and (later) transformers and wire runs hang off it.
 */
export const siteSurveys = pgTable(
  'site_surveys',
  {
    id: uuid('id').primaryKey(),
    companyId: uuid('company_id').notNull(),
    projectId: uuid('project_id').notNull(),
    status: text('status').$type<SurveyStatus>().notNull().default('in_progress'),
    /** The day of the visit, in the company's time zone. */
    visitDate: date('visit_date', { mode: 'string' }),
    soilType: text('soil_type').$type<SoilType>(),
    /** Sprinkler lines to dig around. Null when not checked. */
    hasIrrigation: boolean('has_irrigation'),
    /** Roots, rock, concrete, buried utilities. */
    obstacles: text('obstacles'),
    /** Lighting already on the property, to keep, replace or remove. */
    existingLighting: text('existing_lighting'),
    /** Gates, dogs, parking, who to call on install day. */
    accessNotes: text('access_notes'),
    notes: text('notes'),
    completedAt: timestamptz('completed_at'),
    completedBy: uuid('completed_by'),
    ...businessColumns(),
  },
  (t) => [
    foreignKey({
      name: 'site_surveys_project_fk',
      columns: [t.companyId, t.projectId],
      foreignColumns: [projects.companyId, projects.id],
    }),
    unique('site_surveys_project_key').on(t.projectId),
    unique('site_surveys_company_id_key').on(t.companyId, t.id),
    check('site_surveys_status_check', sql`${t.status} IN ('in_progress', 'completed')`),
    check(
      'site_surveys_soil_type_check',
      sql`${t.soilType} IS NULL OR ${t.soilType} IN ('loam', 'clay', 'sand', 'rock', 'mixed')`,
    ),
    check(
      'site_surveys_completed_check',
      sql`(${t.status} = 'completed') = (${t.completedAt} IS NOT NULL)`,
    ),
  ],
);

/** The part of the yard a measurement is of. */
export const SURVEY_AREA_KINDS = [
  'front_yard',
  'back_yard',
  'side_yard',
  'driveway',
  'walkway',
  'patio',
  'deck',
  'garden_bed',
  'pool',
  'facade',
  'tree',
  'other',
] as const;
export type SurveyAreaKind = (typeof SURVEY_AREA_KINDS)[number];

/** A measured part of the property: a bed, a walkway, a wall, a tree. Feet throughout. */
export const siteSurveyAreas = pgTable(
  'site_survey_areas',
  {
    id: uuid('id').primaryKey(),
    companyId: uuid('company_id').notNull(),
    surveyId: uuid('survey_id').notNull(),
    name: text('name').notNull(),
    kind: text('kind').$type<SurveyAreaKind>().notNull(),
    lengthFt: doublePrecision('length_ft'),
    widthFt: doublePrecision('width_ft'),
    /** Walls and trees: how tall, for aiming and fixture choice. */
    heightFt: doublePrecision('height_ft'),
    photoMediaId: uuid('photo_media_id'),
    notes: text('notes'),
    ...businessColumns(),
  },
  (t) => [
    foreignKey({
      name: 'site_survey_areas_survey_fk',
      columns: [t.companyId, t.surveyId],
      foreignColumns: [siteSurveys.companyId, siteSurveys.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'site_survey_areas_photo_fk',
      columns: [t.companyId, t.photoMediaId],
      foreignColumns: [mediaAssets.companyId, mediaAssets.id],
    }),
    index('site_survey_areas_survey_idx').on(t.surveyId, t.createdAt),
    check(
      'site_survey_areas_kind_check',
      sql`${t.kind} IN ('front_yard', 'back_yard', 'side_yard', 'driveway', 'walkway', 'patio', 'deck', 'garden_bed', 'pool', 'facade', 'tree', 'other')`,
    ),
    check(
      'site_survey_areas_size_check',
      sql`(${t.lengthFt} IS NULL OR ${t.lengthFt} > 0)
        AND (${t.widthFt} IS NULL OR ${t.widthFt} > 0)
        AND (${t.heightFt} IS NULL OR ${t.heightFt} > 0)`,
    ),
  ],
);

/** Where line voltage comes from. */
export const POWER_SOURCE_KINDS = ['outlet', 'panel', 'existing_transformer', 'other'] as const;
export type PowerSourceKind = (typeof POWER_SOURCE_KINDS)[number];

/**
 * A place a transformer can be plugged in or wired to: an outdoor outlet, the panel, an old
 * transformer to replace. What a 120 V circuit can carry limits the transformers on it.
 */
export const sitePowerSources = pgTable(
  'site_power_sources',
  {
    id: uuid('id').primaryKey(),
    companyId: uuid('company_id').notNull(),
    surveyId: uuid('survey_id').notNull(),
    label: text('label').notNull(),
    kind: text('kind').$type<PowerSourceKind>().notNull(),
    /** Where it is: "left of the garage door, 18 in up". */
    location: text('location'),
    /** Line voltage, 120 in the US. */
    voltage: integer('voltage').notNull().default(120),
    circuitAmps: integer('circuit_amps'),
    gfci: boolean('gfci'),
    /** Nothing else on the circuit. */
    dedicatedCircuit: boolean('dedicated_circuit'),
    /** An in-use (bubble) cover, needed for a transformer plugged in outdoors. */
    weatherproofCover: boolean('weatherproof_cover'),
    photoMediaId: uuid('photo_media_id'),
    notes: text('notes'),
    ...businessColumns(),
  },
  (t) => [
    foreignKey({
      name: 'site_power_sources_survey_fk',
      columns: [t.companyId, t.surveyId],
      foreignColumns: [siteSurveys.companyId, siteSurveys.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'site_power_sources_photo_fk',
      columns: [t.companyId, t.photoMediaId],
      foreignColumns: [mediaAssets.companyId, mediaAssets.id],
    }),
    unique('site_power_sources_company_id_key').on(t.companyId, t.id),
    index('site_power_sources_survey_idx').on(t.surveyId, t.createdAt),
    check(
      'site_power_sources_kind_check',
      sql`${t.kind} IN ('outlet', 'panel', 'existing_transformer', 'other')`,
    ),
    check(
      'site_power_sources_numbers_check',
      sql`${t.voltage} BETWEEN 100 AND 480
        AND (${t.circuitAmps} IS NULL OR ${t.circuitAmps} BETWEEN 1 AND 400)`,
    ),
  ],
);

/**
 * A low-voltage transformer planned for the property, usually a catalog model. Its taps let a
 * run start above 12 V to make up for what the wire loses.
 */
export const siteTransformers = pgTable(
  'site_transformers',
  {
    id: uuid('id').primaryKey(),
    companyId: uuid('company_id').notNull(),
    surveyId: uuid('survey_id').notNull(),
    label: text('label').notNull(),
    /** The catalog transformer; null for one typed in by hand. */
    accessoryId: uuid('accessory_id').references(() => accessories.id),
    /** Rated output in watts, copied from the catalog when one is chosen. */
    capacityW: integer('capacity_w').notNull(),
    tapsV: integer('taps_v')
      .array()
      .notNull()
      .default(sql`'{12,13,14,15}'::integer[]`),
    /** What it plugs into. */
    powerSourceId: uuid('power_source_id'),
    location: text('location'),
    notes: text('notes'),
    ...businessColumns(),
  },
  (t) => [
    foreignKey({
      name: 'site_transformers_survey_fk',
      columns: [t.companyId, t.surveyId],
      foreignColumns: [siteSurveys.companyId, siteSurveys.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'site_transformers_power_source_fk',
      columns: [t.companyId, t.powerSourceId],
      foreignColumns: [sitePowerSources.companyId, sitePowerSources.id],
    }),
    unique('site_transformers_company_id_key').on(t.companyId, t.id),
    index('site_transformers_survey_idx').on(t.surveyId, t.createdAt),
    check(
      'site_transformers_numbers_check',
      sql`${t.capacityW} > 0 AND cardinality(${t.tapsV}) BETWEEN 1 AND 24
        AND 0 < ALL(${t.tapsV}) AND 31 > ALL(${t.tapsV})`,
    ),
  ],
);

/** Wire sizes the electrical check knows, in AWG. Lower is thicker. */
export const WIRE_GAUGES = [6, 8, 10, 12, 14, 16, 18] as const;
export type WireGauge = (typeof WIRE_GAUGES)[number];

/**
 * A cable from a transformer out to fixtures. Its fixtures are in order along the cable; that
 * order and the distances between them are what the voltage-drop check needs.
 */
export const siteWireRuns = pgTable(
  'site_wire_runs',
  {
    id: uuid('id').primaryKey(),
    companyId: uuid('company_id').notNull(),
    surveyId: uuid('survey_id').notNull(),
    transformerId: uuid('transformer_id').notNull(),
    label: text('label').notNull(),
    gaugeAwg: integer('gauge_awg').$type<WireGauge>().notNull().default(12),
    /** The transformer tap the run is wired to. Null lets the check suggest one. */
    tapV: integer('tap_v'),
    notes: text('notes'),
    ...businessColumns(),
  },
  (t) => [
    foreignKey({
      name: 'site_wire_runs_survey_fk',
      columns: [t.companyId, t.surveyId],
      foreignColumns: [siteSurveys.companyId, siteSurveys.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'site_wire_runs_transformer_fk',
      columns: [t.companyId, t.transformerId],
      foreignColumns: [siteTransformers.companyId, siteTransformers.id],
    }).onDelete('cascade'),
    unique('site_wire_runs_company_id_key').on(t.companyId, t.id),
    index('site_wire_runs_survey_idx').on(t.surveyId, t.createdAt),
    index('site_wire_runs_transformer_idx').on(t.transformerId),
    check('site_wire_runs_gauge_check', sql`${t.gaugeAwg} IN (6, 8, 10, 12, 14, 16, 18)`),
    check('site_wire_runs_tap_check', sql`${t.tapV} IS NULL OR ${t.tapV} BETWEEN 1 AND 30`),
  ],
);

/**
 * Fixtures on a run, in order from the transformer. `distance_ft` is cable from the previous
 * point on the run (the first from the transformer); `leg_ft` is a branch from the run to the
 * fixture, as from a hub. A daisy chain has legs of 0; a hub has one point and a leg per fixture.
 */
export const siteWireRunFixtures = pgTable(
  'site_wire_run_fixtures',
  {
    id: uuid('id').primaryKey(),
    companyId: uuid('company_id').notNull(),
    runId: uuid('run_id').notNull(),
    position: integer('position').notNull(),
    fixtureId: uuid('fixture_id')
      .notNull()
      .references(() => fixtures.id),
    quantity: integer('quantity').notNull().default(1),
    distanceFt: doublePrecision('distance_ft').notNull(),
    legFt: doublePrecision('leg_ft').notNull().default(0),
    label: text('label'),
    /** The fixture on the lighting plan this entry was measured from, when synced from it. */
    planFixtureId: uuid('plan_fixture_id'),
  },
  (t) => [
    foreignKey({
      name: 'site_wire_run_fixtures_run_fk',
      columns: [t.companyId, t.runId],
      foreignColumns: [siteWireRuns.companyId, siteWireRuns.id],
    }).onDelete('cascade'),
    unique('site_wire_run_fixtures_position_key').on(t.runId, t.position),
    check(
      'site_wire_run_fixtures_values_check',
      sql`${t.position} >= 0 AND ${t.quantity} BETWEEN 1 AND 100
        AND ${t.distanceFt} BETWEEN 0 AND 5000 AND ${t.legFt} BETWEEN 0 AND 1000`,
    ),
  ],
);
