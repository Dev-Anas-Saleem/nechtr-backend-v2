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
  primaryKey,
  text,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import { accessories, fixtures } from './catalog.js';
import { businessColumns, timestamptz } from './columns.js';
import { companies, companyMemberships } from './companies.js';
import { mediaAssets } from './media.js';
import { projects } from './projects.js';

/** One step of a checklist template. */
export interface ChecklistTemplateItem {
  title: string;
  /** A heading to group steps under ("Before you dig", "Wiring", "Before you leave"). */
  section: string | null;
  /** The job can't be completed until it is ticked. */
  required: boolean;
}

/**
 * A company's checklist for install days (call 811 before digging, test every run with a meter,
 * photos before and after). Each install job copies one when it is made, so changing a template
 * never changes jobs already under way. A company has at most one default.
 */
export const checklistTemplates = pgTable(
  'checklist_templates',
  {
    id: uuid('id').primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    name: text('name').notNull(),
    items: jsonb('items').$type<ChecklistTemplateItem[]>().notNull(),
    isDefault: boolean('is_default').notNull().default(false),
    ...businessColumns(),
  },
  (t) => [
    index('checklist_templates_company_idx').on(t.companyId, t.name),
    uniqueIndex('checklist_templates_default_key')
      .on(t.companyId)
      .where(sql`${t.isDefault}`),
  ],
);

/**
 * - planned: made, crew and days being set
 * - in_progress: the crew has started on site
 * - completed: installed; final
 * - cancelled: called off; final
 */
export const INSTALL_JOB_STATUSES = ['planned', 'in_progress', 'completed', 'cancelled'] as const;
export type InstallJobStatus = (typeof INSTALL_JOB_STATUSES)[number];

/**
 * Installing a project's lighting: who goes (the crew), on which days (install appointments of the
 * project), what they tick off, what they photograph, what they used and what they changed from
 * the plan. One live install job per project.
 */
export const installJobs = pgTable(
  'install_jobs',
  {
    id: uuid('id').primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    projectId: uuid('project_id').notNull(),
    title: text('title').notNull(),
    status: text('status').$type<InstallJobStatus>().notNull().default('planned'),
    notes: text('notes'),
    /** The template the checklist was copied from, for reference. */
    checklistTemplateId: uuid('checklist_template_id'),
    startedAt: timestamptz('started_at'),
    completedAt: timestamptz('completed_at'),
    completedBy: uuid('completed_by'),
    completionNotes: text('completion_notes'),
    cancelledAt: timestamptz('cancelled_at'),
    cancelReason: text('cancel_reason'),
    ...businessColumns(),
  },
  (t) => [
    foreignKey({
      name: 'install_jobs_project_fk',
      columns: [t.companyId, t.projectId],
      foreignColumns: [projects.companyId, projects.id],
    }),
    unique('install_jobs_company_id_key').on(t.companyId, t.id),
    uniqueIndex('install_jobs_live_key')
      .on(t.companyId, t.projectId)
      .where(sql`${t.status} <> 'cancelled'`),
    index('install_jobs_company_status_idx').on(t.companyId, t.status, t.createdAt),
    check(
      'install_jobs_status_check',
      sql`${t.status} IN ('planned', 'in_progress', 'completed', 'cancelled')`,
    ),
    check(
      'install_jobs_completed_check',
      sql`${t.status} <> 'completed' OR ${t.completedAt} IS NOT NULL`,
    ),
  ],
);

export const CREW_ROLES = ['lead', 'member'] as const;
export type CrewRole = (typeof CREW_ROLES)[number];

/** Who is on an install job. One lead at most; install days book the crew by default. */
export const installCrew = pgTable(
  'install_crew',
  {
    companyId: uuid('company_id').notNull(),
    installJobId: uuid('install_job_id').notNull(),
    userId: uuid('user_id').notNull(),
    role: text('role').$type<CrewRole>().notNull().default('member'),
  },
  (t) => [
    primaryKey({ name: 'install_crew_pkey', columns: [t.installJobId, t.userId] }),
    foreignKey({
      name: 'install_crew_job_fk',
      columns: [t.companyId, t.installJobId],
      foreignColumns: [installJobs.companyId, installJobs.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'install_crew_member_fk',
      columns: [t.companyId, t.userId],
      foreignColumns: [companyMemberships.companyId, companyMemberships.userId],
    }),
    index('install_crew_user_idx').on(t.companyId, t.userId),
    uniqueIndex('install_crew_lead_key')
      .on(t.installJobId)
      .where(sql`${t.role} = 'lead'`),
    check('install_crew_role_check', sql`${t.role} IN ('lead', 'member')`),
  ],
);

/** One step of a job's checklist, ticked on site. */
export const installChecklistItems = pgTable(
  'install_checklist_items',
  {
    id: uuid('id').primaryKey(),
    companyId: uuid('company_id').notNull(),
    installJobId: uuid('install_job_id').notNull(),
    position: integer('position').notNull().default(0),
    section: text('section'),
    title: text('title').notNull(),
    required: boolean('required').notNull().default(false),
    doneAt: timestamptz('done_at'),
    doneBy: uuid('done_by'),
    note: text('note'),
    ...businessColumns(),
  },
  (t) => [
    foreignKey({
      name: 'install_checklist_items_job_fk',
      columns: [t.companyId, t.installJobId],
      foreignColumns: [installJobs.companyId, installJobs.id],
    }).onDelete('cascade'),
    unique('install_checklist_items_company_id_key').on(t.companyId, t.id),
    index('install_checklist_items_job_idx').on(t.installJobId, t.position),
  ],
);

/**
 * When a photo was taken: before the work, during it, after it (by day), or at night with the
 * lights on (for the handover).
 */
export const INSTALL_PHOTO_PHASES = ['before', 'during', 'after', 'night'] as const;
export type InstallPhotoPhase = (typeof INSTALL_PHOTO_PHASES)[number];

/** A photo the crew took on an install job (the file is a media asset of kind install_photo). */
export const installPhotos = pgTable(
  'install_photos',
  {
    id: uuid('id').primaryKey(),
    companyId: uuid('company_id').notNull(),
    installJobId: uuid('install_job_id').notNull(),
    mediaId: uuid('media_id').notNull(),
    phase: text('phase').$type<InstallPhotoPhase>().notNull(),
    caption: text('caption'),
    /** The checklist step it proves, if any. */
    checklistItemId: uuid('checklist_item_id'),
    ...businessColumns(),
  },
  (t) => [
    foreignKey({
      name: 'install_photos_job_fk',
      columns: [t.companyId, t.installJobId],
      foreignColumns: [installJobs.companyId, installJobs.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'install_photos_media_fk',
      columns: [t.companyId, t.mediaId],
      foreignColumns: [mediaAssets.companyId, mediaAssets.id],
    }),
    foreignKey({
      name: 'install_photos_checklist_item_fk',
      columns: [t.companyId, t.checklistItemId],
      foreignColumns: [installChecklistItems.companyId, installChecklistItems.id],
    }).onDelete('set null'),
    unique('install_photos_media_key').on(t.mediaId),
    index('install_photos_job_idx').on(t.installJobId, t.createdAt),
    check('install_photos_phase_check', sql`${t.phase} IN ('before', 'during', 'after', 'night')`),
  ],
);

export const MATERIAL_ITEM_TYPES = ['fixture', 'accessory', 'custom'] as const;
export type MaterialItemType = (typeof MATERIAL_ITEM_TYPES)[number];

/** What the crew actually used, for job costing and the property's record. */
export const installMaterials = pgTable(
  'install_materials',
  {
    id: uuid('id').primaryKey(),
    companyId: uuid('company_id').notNull(),
    installJobId: uuid('install_job_id').notNull(),
    itemType: text('item_type').$type<MaterialItemType>().notNull(),
    fixtureId: uuid('fixture_id').references(() => fixtures.id),
    accessoryId: uuid('accessory_id').references(() => accessories.id),
    description: text('description').notNull(),
    /** Each, or feet for wire. */
    quantity: doublePrecision('quantity').notNull(),
    unit: text('unit').notNull().default('each'),
    notes: text('notes'),
    ...businessColumns(),
  },
  (t) => [
    foreignKey({
      name: 'install_materials_job_fk',
      columns: [t.companyId, t.installJobId],
      foreignColumns: [installJobs.companyId, installJobs.id],
    }).onDelete('cascade'),
    index('install_materials_job_idx').on(t.installJobId, t.createdAt),
    check(
      'install_materials_item_check',
      sql`(${t.itemType} = 'fixture' AND ${t.fixtureId} IS NOT NULL AND ${t.accessoryId} IS NULL)
        OR (${t.itemType} = 'accessory' AND ${t.accessoryId} IS NOT NULL AND ${t.fixtureId} IS NULL)
        OR (${t.itemType} = 'custom' AND ${t.fixtureId} IS NULL AND ${t.accessoryId} IS NULL)`,
    ),
    check('install_materials_quantity_check', sql`${t.quantity} > 0`),
  ],
);

/**
 * What the crew changed from the plan:
 * - added: a fixture that wasn't on the plan
 * - moved: a planned fixture put somewhere else
 * - removed: a planned fixture left out
 * - replaced: a planned fixture swapped for another catalog fixture
 */
export const AS_BUILT_KINDS = ['added', 'moved', 'removed', 'replaced'] as const;
export type AsBuiltKind = (typeof AS_BUILT_KINDS)[number];

/**
 * A change from the plan, written back to the project's lighting plan when it is recorded, so the
 * plan shows what is really in the ground (the as-built plan in the handover pack).
 */
export const asBuiltChanges = pgTable(
  'as_built_changes',
  {
    id: uuid('id').primaryKey(),
    companyId: uuid('company_id').notNull(),
    installJobId: uuid('install_job_id').notNull(),
    kind: text('kind').$type<AsBuiltKind>().notNull(),
    /** The plan fixture changed, or added. No foreign key: a removed one is deleted from the plan. */
    planFixtureId: uuid('plan_fixture_id'),
    /** The catalog fixture added or put in instead. */
    fixtureId: uuid('fixture_id').references(() => fixtures.id),
    /** Where it went, in plan units. */
    x: doublePrecision('x'),
    y: doublePrecision('y'),
    note: text('note'),
    /** When the plan was changed; null when the project has no lighting plan. */
    appliedAt: timestamptz('applied_at'),
    ...businessColumns(),
  },
  (t) => [
    foreignKey({
      name: 'as_built_changes_job_fk',
      columns: [t.companyId, t.installJobId],
      foreignColumns: [installJobs.companyId, installJobs.id],
    }).onDelete('cascade'),
    index('as_built_changes_job_idx').on(t.installJobId, t.createdAt),
    check(
      'as_built_changes_kind_check',
      sql`${t.kind} IN ('added', 'moved', 'removed', 'replaced')`,
    ),
    check(
      'as_built_changes_values_check',
      sql`(${t.kind} <> 'added' OR ${t.fixtureId} IS NOT NULL)
        AND (${t.kind} <> 'replaced' OR (${t.fixtureId} IS NOT NULL AND ${t.planFixtureId} IS NOT NULL))
        AND (${t.kind} NOT IN ('moved', 'removed') OR ${t.planFixtureId} IS NOT NULL)
        AND (${t.kind} <> 'moved' OR (${t.x} IS NOT NULL AND ${t.y} IS NOT NULL))`,
    ),
  ],
);
