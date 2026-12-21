import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';

import { businessColumns } from './columns.js';

/**
 * The curated fixture catalog. Global, not per company: Nechtr staff (platform role
 * catalog_editor) maintain it and every contractor reads it. No RLS; the app role may only read.
 */
export const fixtureBrands = pgTable(
  'fixture_brands',
  {
    id: uuid('id').primaryKey(),
    name: text('name').notNull(),
    website: text('website'),
    active: boolean('active').notNull().default(true),
    ...businessColumns(),
  },
  (t) => [unique('fixture_brands_name_key').on(t.name)],
);

/** What a fixture is for. Drives how it is drawn in the render prompt. */
export const FIXTURE_TYPES = [
  'path',
  'spot',
  'flood',
  'well',
  'wall_wash',
  'downlight',
  'step',
  'hardscape',
  'bollard',
  'underwater',
  'string',
] as const;
export type FixtureType = (typeof FIXTURE_TYPES)[number];

/** The shape of the light it throws. */
export const BEAM_TYPES = [
  'narrow_spot',
  'spot',
  'narrow_flood',
  'flood',
  'wide_flood',
  'wash',
  'omni',
  'downward',
] as const;
export type BeamType = (typeof BEAM_TYPES)[number];

/** Optional hints the render prompt builder uses beyond the plain specs. */
export interface RenderHints {
  /** e.g. "warm white", "amber" */
  lightColor?: string;
  /** 0 to 1, relative brightness in the render */
  intensity?: number;
  /** Free text appended to the prompt for this fixture */
  prompt?: string;
}

export const fixtures = pgTable(
  'fixtures',
  {
    id: uuid('id').primaryKey(),
    brandId: uuid('brand_id')
      .notNull()
      .references(() => fixtureBrands.id),
    /** The manufacturer's model or part number, as it goes on a parts list. */
    model: text('model').notNull(),
    name: text('name').notNull(),
    fixtureType: text('fixture_type').$type<FixtureType>().notNull(),
    beamType: text('beam_type').$type<BeamType>(),
    beamAngleDeg: integer('beam_angle_deg'),
    lumens: integer('lumens'),
    wattage: doublePrecision('wattage'),
    colorTempK: integer('color_temp_k'),
    voltage: text('voltage'),
    /**
     * The supply voltage range the fixture is rated for (LEDs often 9 to 15 V). The voltage-drop
     * check warns when a fixture gets less or more. Null uses the company's defaults.
     */
    minVoltage: doublePrecision('min_voltage'),
    maxVoltage: doublePrecision('max_voltage'),
    finish: text('finish'),
    ipRating: text('ip_rating'),
    /** The manufacturer's warranty in months (lifetime: 1200). Null when unknown. */
    warrantyMonths: integer('warranty_months'),
    description: text('description'),
    imageUrl: text('image_url'),
    renderHints: jsonb('render_hints').$type<RenderHints>().notNull().default({}),
    /**
     * Other names contractors use for this fixture ("brass bullet", "mushroom"), matched when a
     * parts list is spoken or typed. Lower case; staff maintain them with the catalog.
     */
    aliases: text('aliases')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    active: boolean('active').notNull().default(true),
    ...businessColumns(),
  },
  (t) => [
    unique('fixtures_brand_model_key').on(t.brandId, t.model),
    index('fixtures_type_idx').on(t.fixtureType, t.name),
    check(
      'fixtures_type_check',
      sql`${t.fixtureType} IN ('path', 'spot', 'flood', 'well', 'wall_wash', 'downlight', 'step', 'hardscape', 'bollard', 'underwater', 'string')`,
    ),
    check(
      'fixtures_beam_type_check',
      sql`${t.beamType} IS NULL OR ${t.beamType} IN ('narrow_spot', 'spot', 'narrow_flood', 'flood', 'wide_flood', 'wash', 'omni', 'downward')`,
    ),
    check(
      'fixtures_specs_check',
      sql`(${t.beamAngleDeg} IS NULL OR ${t.beamAngleDeg} BETWEEN 1 AND 360)
        AND (${t.lumens} IS NULL OR ${t.lumens} >= 0)
        AND (${t.wattage} IS NULL OR ${t.wattage} >= 0)
        AND (${t.colorTempK} IS NULL OR ${t.colorTempK} BETWEEN 1000 AND 10000)
        AND (${t.warrantyMonths} IS NULL OR ${t.warrantyMonths} BETWEEN 0 AND 1200)`,
    ),
    check(
      'fixtures_voltage_range_check',
      sql`(${t.minVoltage} IS NULL OR ${t.minVoltage} BETWEEN 1 AND 30)
        AND (${t.maxVoltage} IS NULL OR ${t.maxVoltage} BETWEEN 1 AND 30)
        AND (${t.minVoltage} IS NULL OR ${t.maxVoltage} IS NULL OR ${t.minVoltage} < ${t.maxVoltage})`,
    ),
  ],
);

/** What an accessory is. Transformers carry a capacity; wire is sold by the foot. */
export const ACCESSORY_KINDS = [
  'transformer',
  'wire',
  'connector',
  'hub',
  'mount',
  'stake',
  'lamp',
  'timer',
  'other',
] as const;
export type AccessoryKind = (typeof ACCESSORY_KINDS)[number];

export const ACCESSORY_UNITS = ['each', 'ft'] as const;
export type AccessoryUnit = (typeof ACCESSORY_UNITS)[number];

/**
 * Parts that go with fixtures on a parts list: transformers, wire, connectors, stakes, lamps.
 * Global like fixtures; staff maintain them, bundle rules add them to a BOM.
 */
export const accessories = pgTable(
  'accessories',
  {
    id: uuid('id').primaryKey(),
    brandId: uuid('brand_id')
      .notNull()
      .references(() => fixtureBrands.id),
    model: text('model').notNull(),
    name: text('name').notNull(),
    kind: text('kind').$type<AccessoryKind>().notNull(),
    unit: text('unit').$type<AccessoryUnit>().notNull().default('each'),
    /** Transformers: rated output in watts. */
    capacityW: integer('capacity_w'),
    /**
     * Transformers: the secondary taps in volts (12, 13, 14, 15). A higher tap makes up for
     * voltage lost on a long run.
     */
    tapsV: integer('taps_v').array(),
    /** Wire: the size in AWG (12 for 12/2 cable). Lower is thicker. */
    gaugeAwg: integer('gauge_awg'),
    /** Sold in packs of this many units (a 250 ft spool). Null when sold one at a time. */
    packSize: integer('pack_size'),
    /** The manufacturer's warranty in months (lifetime: 1200). Null when unknown. */
    warrantyMonths: integer('warranty_months'),
    description: text('description'),
    aliases: text('aliases')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    active: boolean('active').notNull().default(true),
    ...businessColumns(),
  },
  (t) => [
    unique('accessories_brand_model_key').on(t.brandId, t.model),
    index('accessories_kind_idx').on(t.kind, t.name),
    check(
      'accessories_kind_check',
      sql`${t.kind} IN ('transformer', 'wire', 'connector', 'hub', 'mount', 'stake', 'lamp', 'timer', 'other')`,
    ),
    check('accessories_unit_check', sql`${t.unit} IN ('each', 'ft')`),
    check(
      'accessories_numbers_check',
      sql`(${t.capacityW} IS NULL OR ${t.capacityW} > 0) AND (${t.packSize} IS NULL OR ${t.packSize} > 0)
        AND (${t.warrantyMonths} IS NULL OR ${t.warrantyMonths} BETWEEN 0 AND 1200)`,
    ),
    check(
      'accessories_electrical_check',
      sql`(${t.gaugeAwg} IS NULL OR ${t.gaugeAwg} IN (6, 8, 10, 12, 14, 16, 18))
        AND (${t.tapsV} IS NULL OR (cardinality(${t.tapsV}) BETWEEN 1 AND 24 AND 0 < ALL(${t.tapsV}) AND 31 > ALL(${t.tapsV})))`,
    ),
    index('accessories_wire_gauge_idx')
      .on(t.gaugeAwg)
      .where(sql`${t.kind} = 'wire'`),
  ],
);
