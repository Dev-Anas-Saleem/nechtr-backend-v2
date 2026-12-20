import { sql } from 'drizzle-orm';
import {
  check,
  doublePrecision,
  foreignKey,
  index,
  integer,
  pgTable,
  text,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';

import { fixtures } from './catalog.js';
import { businessColumns } from './columns.js';
import { scenes } from './projects.js';

/**
 * A catalog fixture placed on a scene's photo. Positions are fractions of the photo's width and
 * height from the top-left corner, so they hold at any display or render resolution.
 */
export const fixturePlacements = pgTable(
  'fixture_placements',
  {
    id: uuid('id').primaryKey(),
    companyId: uuid('company_id').notNull(),
    projectId: uuid('project_id').notNull(),
    sceneId: uuid('scene_id').notNull(),
    fixtureId: uuid('fixture_id')
      .notNull()
      .references(() => fixtures.id),
    x: doublePrecision('x').notNull(),
    y: doublePrecision('y').notNull(),
    /** Where the beam points, in degrees clockwise from straight up on the photo. */
    aimDeg: integer('aim_deg'),
    /** 0 to 1. Overrides the fixture's default brightness in the render. */
    intensity: doublePrecision('intensity'),
    label: text('label'),
    ...businessColumns(),
  },
  (t) => [
    foreignKey({
      name: 'fixture_placements_scene_fk',
      columns: [t.companyId, t.sceneId],
      foreignColumns: [scenes.companyId, scenes.id],
    }),
    unique('fixture_placements_company_id_key').on(t.companyId, t.id),
    index('fixture_placements_scene_idx').on(t.sceneId),
    index('fixture_placements_project_idx').on(t.projectId),
    check(
      'fixture_placements_values_check',
      sql`${t.x} BETWEEN 0 AND 1 AND ${t.y} BETWEEN 0 AND 1
        AND (${t.aimDeg} IS NULL OR ${t.aimDeg} BETWEEN 0 AND 359)
        AND (${t.intensity} IS NULL OR ${t.intensity} BETWEEN 0 AND 1)`,
    ),
  ],
);
