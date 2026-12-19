import { sql } from 'drizzle-orm';
import {
  check,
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
import { properties } from './customers.js';
import { mediaAssets } from './media.js';

/**
 * Where a lighting job is in its life, from first contact to years of service. Each later module
 * moves it with a domain event (proposal.signed moves it to won); until then people set it by hand.
 */
export const PROJECT_STAGES = [
  'lead',
  'design',
  'proposed',
  'won',
  'ordered',
  'installed',
  'handed_over',
  'in_service',
  'lost',
] as const;
export type ProjectStage = (typeof PROJECT_STAGES)[number];

/** A lighting job for one client's property. Everything a contractor designs hangs off one. */
export const projects = pgTable(
  'projects',
  {
    id: uuid('id').primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    name: text('name').notNull(),
    stage: text('stage').$type<ProjectStage>().notNull().default('design'),
    stageChangedAt: timestamptz('stage_changed_at').notNull().defaultNow(),
    /** The client's property this job is for. Null while a draft has no client yet. */
    propertyId: uuid('property_id'),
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
      'projects_stage_check',
      sql`${t.stage} IN ('lead', 'design', 'proposed', 'won', 'ordered', 'installed', 'handed_over', 'in_service', 'lost')`,
    ),
    index('projects_company_stage_idx')
      .on(t.companyId, t.stage)
      .where(sql`${t.deletedAt} IS NULL`),
    // Composite key: a project can only point at a property of its own company.
    foreignKey({
      name: 'projects_property_fk',
      columns: [t.companyId, t.propertyId],
      foreignColumns: [properties.companyId, properties.id],
    }),
    index('projects_property_idx')
      .on(t.propertyId)
      .where(sql`${t.deletedAt} IS NULL`),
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
