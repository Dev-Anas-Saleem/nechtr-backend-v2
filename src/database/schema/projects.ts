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

import { businessColumns, timestamptz } from './columns.js';
import { companies } from './companies.js';
import { mediaAssets } from './media.js';

export const PROJECT_STATUSES = ['draft', 'presented', 'won', 'lost', 'installed'] as const;
export type ProjectStatus = (typeof PROJECT_STATUSES)[number];

/** A lighting job for one client's property. Everything a contractor designs hangs off one. */
export const projects = pgTable(
  'projects',
  {
    id: uuid('id').primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    name: text('name').notNull(),
    status: text('status').$type<ProjectStatus>().notNull().default('draft'),
    clientName: text('client_name'),
    clientEmail: text('client_email'),
    clientPhone: text('client_phone'),
    address: text('address'),
    latitude: doublePrecision('latitude'),
    longitude: doublePrecision('longitude'),
    notes: text('notes'),
    ...businessColumns(),
    deletedAt: timestamptz('deleted_at'),
  },
  (t) => [
    // Target of the composite foreign keys that keep child rows in the project's company.
    unique('projects_company_id_key').on(t.companyId, t.id),
    index('projects_company_created_idx')
      .on(t.companyId, t.createdAt)
      .where(sql`${t.deletedAt} IS NULL`),
    check(
      'projects_status_check',
      sql`${t.status} IN ('draft', 'presented', 'won', 'lost', 'installed')`,
    ),
    check(
      'projects_coordinates_check',
      sql`(${t.latitude} IS NULL) = (${t.longitude} IS NULL)
        AND (${t.latitude} IS NULL OR ${t.latitude} BETWEEN -90 AND 90)
        AND (${t.longitude} IS NULL OR ${t.longitude} BETWEEN -180 AND 180)`,
    ),
  ],
);

/**
 * One view of the property (front yard, driveway, back patio). Each scene gets a photo, fixtures
 * placed on it and the night renders made from it.
 */
export const scenes = pgTable(
  'scenes',
  {
    id: uuid('id').primaryKey(),
    companyId: uuid('company_id').notNull(),
    projectId: uuid('project_id').notNull(),
    name: text('name').notNull(),
    /** Sort order inside the project, lowest first. */
    position: integer('position').notNull().default(0),
    notes: text('notes'),
    /** The site photo fixtures are placed on and renders are made from. */
    photoMediaId: uuid('photo_media_id'),
    ...businessColumns(),
    deletedAt: timestamptz('deleted_at'),
  },
  (t) => [
    // Composite key: a scene can only belong to a project of its own company.
    foreignKey({
      name: 'scenes_project_fk',
      columns: [t.companyId, t.projectId],
      foreignColumns: [projects.companyId, projects.id],
    }),
    // Null until a photo is chosen; then it must be a file of the same company.
    foreignKey({
      name: 'scenes_photo_fk',
      columns: [t.companyId, t.photoMediaId],
      foreignColumns: [mediaAssets.companyId, mediaAssets.id],
    }),
    unique('scenes_company_id_key').on(t.companyId, t.id),
    index('scenes_project_idx')
      .on(t.projectId, t.position)
      .where(sql`${t.deletedAt} IS NULL`),
  ],
);
