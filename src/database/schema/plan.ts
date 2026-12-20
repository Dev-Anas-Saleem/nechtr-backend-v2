import { sql } from 'drizzle-orm';
import {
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
} from 'drizzle-orm/pg-core';

import { fixtures } from './catalog.js';
import { businessColumns } from './columns.js';
import { fixturePlacements } from './design.js';
import { mediaAssets } from './media.js';
import { projects } from './projects.js';
import { siteTransformers, siteWireRuns } from './site.js';

/** A point on the plan, in plan units from the top-left corner. */
export interface PlanPoint {
  x: number;
  y: number;
}

/**
 * What the plan is drawn over:
 * - blank: a grid; one unit is usually one foot
 * - satellite: an aerial image of the property, uploaded by the app
 * - drawing: a site plan or survey drawing, photographed or exported
 */
export const PLAN_BASE_KINDS = ['blank', 'satellite', 'drawing'] as const;
export type PlanBaseKind = (typeof PLAN_BASE_KINDS)[number];

/**
 * The top-down lighting plan of a project, one per project. Everything on it is in plan units
 * (the base image's pixels, or feet on a blank grid) and `feet_per_unit` turns them into feet, so
 * changing the scale never moves anything: lengths are computed when read.
 */
export const lightingPlans = pgTable(
  'lighting_plans',
  {
    id: uuid('id').primaryKey(),
    companyId: uuid('company_id').notNull(),
    projectId: uuid('project_id').notNull(),
    baseKind: text('base_kind').$type<PlanBaseKind>().notNull().default('blank'),
    baseMediaId: uuid('base_media_id'),
    /** The drawing area in plan units: the base image's size, or the grid's. */
    width: doublePrecision('width').notNull(),
    height: doublePrecision('height').notNull(),
    feetPerUnit: doublePrecision('feet_per_unit').notNull().default(1),
    /** Where north points, in degrees clockwise from straight up on the plan. */
    northDeg: integer('north_deg'),
    notes: text('notes'),
    ...businessColumns(),
  },
  (t) => [
    foreignKey({
      name: 'lighting_plans_project_fk',
      columns: [t.companyId, t.projectId],
      foreignColumns: [projects.companyId, projects.id],
    }),
    foreignKey({
      name: 'lighting_plans_base_media_fk',
      columns: [t.companyId, t.baseMediaId],
      foreignColumns: [mediaAssets.companyId, mediaAssets.id],
    }),
    unique('lighting_plans_project_key').on(t.projectId),
    unique('lighting_plans_company_id_key').on(t.companyId, t.id),
    check(
      'lighting_plans_base_kind_check',
      sql`${t.baseKind} IN ('blank', 'satellite', 'drawing')`,
    ),
    check(
      'lighting_plans_numbers_check',
      sql`${t.width} > 0 AND ${t.width} <= 100000 AND ${t.height} > 0 AND ${t.height} <= 100000
        AND ${t.feetPerUnit} > 0 AND ${t.feetPerUnit} <= 1000
        AND (${t.northDeg} IS NULL OR ${t.northDeg} BETWEEN 0 AND 359)`,
    ),
  ],
);

/** A named area of the yard on the plan (Front yard, Driveway), later a switched lighting zone. */
export const planZones = pgTable(
  'plan_zones',
  {
    id: uuid('id').primaryKey(),
    companyId: uuid('company_id').notNull(),
    planId: uuid('plan_id').notNull(),
    name: text('name').notNull(),
    /** "#RRGGBB" for the outline and fill. */
    color: text('color'),
    /** The outline, at least 3 points. */
    points: jsonb('points').$type<PlanPoint[]>().notNull(),
    notes: text('notes'),
    ...businessColumns(),
  },
  (t) => [
    foreignKey({
      name: 'plan_zones_plan_fk',
      columns: [t.companyId, t.planId],
      foreignColumns: [lightingPlans.companyId, lightingPlans.id],
    }).onDelete('cascade'),
    index('plan_zones_plan_idx').on(t.planId, t.createdAt),
    check('plan_zones_color_check', sql`${t.color} IS NULL OR ${t.color} ~ '^#[0-9A-Fa-f]{6}$'`),
  ],
);

/**
 * Points on the plan that are not fixtures:
 * - transformer: where a survey transformer goes; wire runs start here
 * - hub: a junction where legs fan out to fixtures (drawn; lengths come from the runs)
 * - note: a callout for the crew ("bore under the walk")
 */
export const PLAN_MARKER_KINDS = ['transformer', 'hub', 'note'] as const;
export type PlanMarkerKind = (typeof PLAN_MARKER_KINDS)[number];

export const planMarkers = pgTable(
  'plan_markers',
  {
    id: uuid('id').primaryKey(),
    companyId: uuid('company_id').notNull(),
    planId: uuid('plan_id').notNull(),
    kind: text('kind').$type<PlanMarkerKind>().notNull(),
    /** The survey transformer, for kind transformer. */
    transformerId: uuid('transformer_id'),
    x: doublePrecision('x').notNull(),
    y: doublePrecision('y').notNull(),
    label: text('label'),
    notes: text('notes'),
    ...businessColumns(),
  },
  (t) => [
    foreignKey({
      name: 'plan_markers_plan_fk',
      columns: [t.companyId, t.planId],
      foreignColumns: [lightingPlans.companyId, lightingPlans.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'plan_markers_transformer_fk',
      columns: [t.companyId, t.transformerId],
      foreignColumns: [siteTransformers.companyId, siteTransformers.id],
    }).onDelete('cascade'),
    unique('plan_markers_transformer_key').on(t.companyId, t.transformerId),
    index('plan_markers_plan_idx').on(t.planId, t.createdAt),
    check('plan_markers_kind_check', sql`${t.kind} IN ('transformer', 'hub', 'note')`),
    check(
      'plan_markers_transformer_check',
      sql`(${t.kind} = 'transformer') = (${t.transformerId} IS NOT NULL)`,
    ),
  ],
);

/**
 * One physical fixture on the plan. It can be shown on several scene photos (its placements) and
 * hang off one wire run.
 */
export const planFixtures = pgTable(
  'plan_fixtures',
  {
    id: uuid('id').primaryKey(),
    companyId: uuid('company_id').notNull(),
    planId: uuid('plan_id').notNull(),
    fixtureId: uuid('fixture_id')
      .notNull()
      .references(() => fixtures.id),
    x: doublePrecision('x').notNull(),
    y: doublePrecision('y').notNull(),
    /** Where the beam points, in degrees clockwise from straight up on the plan. */
    aimDeg: integer('aim_deg'),
    /** Cable that climbs a wall or tree to the fixture, in feet, added to its leg. */
    riseFt: doublePrecision('rise_ft').notNull().default(0),
    label: text('label'),
    notes: text('notes'),
    ...businessColumns(),
  },
  (t) => [
    foreignKey({
      name: 'plan_fixtures_plan_fk',
      columns: [t.companyId, t.planId],
      foreignColumns: [lightingPlans.companyId, lightingPlans.id],
    }).onDelete('cascade'),
    unique('plan_fixtures_company_id_key').on(t.companyId, t.id),
    index('plan_fixtures_plan_idx').on(t.planId, t.createdAt),
    check(
      'plan_fixtures_values_check',
      sql`(${t.aimDeg} IS NULL OR ${t.aimDeg} BETWEEN 0 AND 359)
        AND ${t.riseFt} BETWEEN 0 AND 200`,
    ),
  ],
);

/** Links a plan fixture to its placements on scene photos. A placement is one plan fixture's. */
export const planFixturePlacements = pgTable(
  'plan_fixture_placements',
  {
    id: uuid('id').primaryKey(),
    companyId: uuid('company_id').notNull(),
    planFixtureId: uuid('plan_fixture_id').notNull(),
    placementId: uuid('placement_id').notNull(),
  },
  (t) => [
    foreignKey({
      name: 'plan_fixture_placements_fixture_fk',
      columns: [t.companyId, t.planFixtureId],
      foreignColumns: [planFixtures.companyId, planFixtures.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'plan_fixture_placements_placement_fk',
      columns: [t.companyId, t.placementId],
      foreignColumns: [fixturePlacements.companyId, fixturePlacements.id],
    }).onDelete('cascade'),
    unique('plan_fixture_placements_placement_key').on(t.companyId, t.placementId),
    index('plan_fixture_placements_fixture_idx').on(t.planFixtureId),
  ],
);

/**
 * A survey wire run drawn on the plan. It starts at its transformer's marker and follows `path`
 * (the trunk); each of its fixtures joins the trunk at the nearest point, by a straight leg.
 */
export const planWireRuns = pgTable(
  'plan_wire_runs',
  {
    id: uuid('id').primaryKey(),
    companyId: uuid('company_id').notNull(),
    planId: uuid('plan_id').notNull(),
    wireRunId: uuid('wire_run_id').notNull(),
    /** Bends of the trunk after the transformer, in order. May be empty (all legs). */
    path: jsonb('path').$type<PlanPoint[]>().notNull().default([]),
    ...businessColumns(),
  },
  (t) => [
    foreignKey({
      name: 'plan_wire_runs_plan_fk',
      columns: [t.companyId, t.planId],
      foreignColumns: [lightingPlans.companyId, lightingPlans.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'plan_wire_runs_wire_run_fk',
      columns: [t.companyId, t.wireRunId],
      foreignColumns: [siteWireRuns.companyId, siteWireRuns.id],
    }).onDelete('cascade'),
    unique('plan_wire_runs_company_id_key').on(t.companyId, t.id),
    unique('plan_wire_runs_wire_run_key').on(t.companyId, t.wireRunId),
    index('plan_wire_runs_plan_idx').on(t.planId, t.createdAt),
  ],
);

/** Which run a plan fixture is wired to. A fixture is on at most one run. */
export const planRunFixtures = pgTable(
  'plan_run_fixtures',
  {
    id: uuid('id').primaryKey(),
    companyId: uuid('company_id').notNull(),
    runId: uuid('run_id').notNull(),
    planFixtureId: uuid('plan_fixture_id').notNull(),
  },
  (t) => [
    foreignKey({
      name: 'plan_run_fixtures_run_fk',
      columns: [t.companyId, t.runId],
      foreignColumns: [planWireRuns.companyId, planWireRuns.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'plan_run_fixtures_fixture_fk',
      columns: [t.companyId, t.planFixtureId],
      foreignColumns: [planFixtures.companyId, planFixtures.id],
    }).onDelete('cascade'),
    unique('plan_run_fixtures_fixture_key').on(t.companyId, t.planFixtureId),
    index('plan_run_fixtures_run_idx').on(t.runId),
  ],
);
