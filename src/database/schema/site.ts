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
