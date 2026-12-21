import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import { accessories, fixtures } from './catalog.js';
import { businessColumns, timestamptz } from './columns.js';
import { companies } from './companies.js';
import { customers, properties } from './customers.js';
import { documents } from './documents.js';
import { invoices } from './payments.js';
import { projects } from './projects.js';
import { appointments } from './scheduling.js';

// ---- Installed asset register ----

/**
 * - fixture: a light from the catalog (or typed in)
 * - transformer: a low-voltage transformer
 * - controller: a timer, photocell, smart hub or app controller
 * - other: anything else worth keeping a record of (a hub, a splice box)
 */
export const ASSET_KINDS = ['fixture', 'transformer', 'controller', 'other'] as const;
export type AssetKind = (typeof ASSET_KINDS)[number];

/**
 * - active: in the ground and working
 * - replaced: swapped for another asset (replaced_by_id)
 * - removed: taken out, nothing in its place
 */
export const ASSET_STATUSES = ['active', 'replaced', 'removed'] as const;
export type AssetStatus = (typeof ASSET_STATUSES)[number];

/** How a fixture was left at the walkthrough, kept so a service visit can put it back. */
export interface AssetSettings {
  aimDeg?: number | null;
  beamDeg?: number | null;
  brightnessPct?: number | null;
  lamp?: string | null;
  colorTempK?: number | null;
}

/**
 * One thing installed at a client's property: each fixture, transformer and controller, with
 * where it is, when it went in and when its warranties end. Built from the as-built plan when the
 * client signs off the handover, then kept up by service visits (replaced, removed, added). The
 * property's record outlives the project.
 */
export const installedAssets = pgTable(
  'installed_assets',
  {
    id: uuid('id').primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    propertyId: uuid('property_id').notNull(),
    /** The job that installed it; null for one added later by hand. */
    projectId: uuid('project_id'),
    kind: text('kind').$type<AssetKind>().notNull(),
    fixtureId: uuid('fixture_id').references(() => fixtures.id),
    accessoryId: uuid('accessory_id').references(() => accessories.id),
    /** What it is, as the client and crew know it ("Bronze up light"). */
    name: text('name').notNull(),
    /** Where it is ("Oak, north side"). */
    label: text('label'),
    serialNumber: text('serial_number'),
    /** The plan fixture or survey transformer it came from, so building the register twice is safe. */
    sourceId: uuid('source_id'),
    status: text('status').$type<AssetStatus>().notNull().default('active'),
    installedOn: date('installed_on', { mode: 'string' }).notNull(),
    /** The manufacturer's warranty, from the catalog when the asset was recorded. */
    productWarrantyMonths: integer('product_warranty_months'),
    productWarrantyEndsOn: date('product_warranty_ends_on', { mode: 'string' }),
    /** The company's own workmanship warranty (company setting laborWarrantyMonths). */
    laborWarrantyEndsOn: date('labor_warranty_ends_on', { mode: 'string' }),
    settings: jsonb('settings').$type<AssetSettings>().notNull().default({}),
    replacedById: uuid('replaced_by_id'),
    endedOn: date('ended_on', { mode: 'string' }),
    endReason: text('end_reason'),
    notes: text('notes'),
    ...businessColumns(),
  },
  (t) => [
    unique('installed_assets_company_id_key').on(t.companyId, t.id),
    uniqueIndex('installed_assets_source_key')
      .on(t.companyId, t.sourceId)
      .where(sql`${t.sourceId} IS NOT NULL`),
    foreignKey({
      name: 'installed_assets_property_fk',
      columns: [t.companyId, t.propertyId],
      foreignColumns: [properties.companyId, properties.id],
    }),
    foreignKey({
      name: 'installed_assets_project_fk',
      columns: [t.companyId, t.projectId],
      foreignColumns: [projects.companyId, projects.id],
    }),
    foreignKey({
      name: 'installed_assets_replaced_by_fk',
      columns: [t.companyId, t.replacedById],
      foreignColumns: [t.companyId, t.id],
    }),
    index('installed_assets_property_idx').on(t.propertyId, t.status),
    // The warranty scan: active assets by when their warranties end.
    index('installed_assets_product_warranty_idx')
      .on(t.companyId, t.productWarrantyEndsOn)
      .where(sql`${t.status} = 'active'`),
    index('installed_assets_labor_warranty_idx')
      .on(t.companyId, t.laborWarrantyEndsOn)
      .where(sql`${t.status} = 'active'`),
    check(
      'installed_assets_kind_check',
      sql`${t.kind} IN ('fixture', 'transformer', 'controller', 'other')`,
    ),
    check('installed_assets_status_check', sql`${t.status} IN ('active', 'replaced', 'removed')`),
    check(
      'installed_assets_ended_check',
      sql`(${t.status} = 'active') = (${t.endedOn} IS NULL)
        AND (${t.status} = 'replaced') = (${t.replacedById} IS NOT NULL)`,
    ),
    check(
      'installed_assets_warranty_check',
      sql`${t.productWarrantyMonths} IS NULL OR ${t.productWarrantyMonths} BETWEEN 0 AND 1200`,
    ),
  ],
);

// ---- Warranty claims ----

/** product: the manufacturer's warranty; labor: the company's workmanship warranty. */
export const WARRANTY_COVERS = ['product', 'labor'] as const;
export type WarrantyCover = (typeof WARRANTY_COVERS)[number];

/**
 * - open: reported, being looked at
 * - submitted: sent to the manufacturer (their reference on it)
 * - approved / denied: the manufacturer's (or the company's) answer
 * - resolved: fixed, replaced or credited; final
 */
export const WARRANTY_CLAIM_STATUSES = [
  'open',
  'submitted',
  'approved',
  'denied',
  'resolved',
] as const;
export type WarrantyClaimStatus = (typeof WARRANTY_CLAIM_STATUSES)[number];

export const WARRANTY_RESOLUTIONS = ['repaired', 'replaced', 'credited', 'none'] as const;
export type WarrantyResolution = (typeof WARRANTY_RESOLUTIONS)[number];

/** A warranty claim on one installed asset: what failed, under which warranty, and the outcome. */
export const warrantyClaims = pgTable(
  'warranty_claims',
  {
    id: uuid('id').primaryKey(),
    companyId: uuid('company_id').notNull(),
    assetId: uuid('asset_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    /** The service visit where it was found, when there was one. */
    visitId: uuid('visit_id'),
    cover: text('cover').$type<WarrantyCover>().notNull(),
    issue: text('issue').notNull(),
    status: text('status').$type<WarrantyClaimStatus>().notNull().default('open'),
    /** Whether the warranty was still running when the claim was made. */
    inWarranty: boolean('in_warranty').notNull(),
    manufacturerRef: text('manufacturer_ref'),
    decisionNotes: text('decision_notes'),
    resolution: text('resolution').$type<WarrantyResolution>(),
    resolutionNotes: text('resolution_notes'),
    /** The new asset, when the claim was resolved by replacing it. */
    replacementAssetId: uuid('replacement_asset_id'),
    submittedAt: timestamptz('submitted_at'),
    decidedAt: timestamptz('decided_at'),
    resolvedAt: timestamptz('resolved_at'),
    ...businessColumns(),
  },
  (t) => [
    foreignKey({
      name: 'warranty_claims_asset_fk',
      columns: [t.companyId, t.assetId],
      foreignColumns: [installedAssets.companyId, installedAssets.id],
    }),
    foreignKey({
      name: 'warranty_claims_property_fk',
      columns: [t.companyId, t.propertyId],
      foreignColumns: [properties.companyId, properties.id],
    }),
    foreignKey({
      name: 'warranty_claims_visit_fk',
      columns: [t.companyId, t.visitId],
      foreignColumns: [serviceVisits.companyId, serviceVisits.id],
    }),
    foreignKey({
      name: 'warranty_claims_replacement_fk',
      columns: [t.companyId, t.replacementAssetId],
      foreignColumns: [installedAssets.companyId, installedAssets.id],
    }),
    index('warranty_claims_company_status_idx').on(t.companyId, t.status, t.createdAt),
    index('warranty_claims_asset_idx').on(t.assetId, t.createdAt),
    check('warranty_claims_cover_check', sql`${t.cover} IN ('product', 'labor')`),
    check(
      'warranty_claims_status_check',
      sql`${t.status} IN ('open', 'submitted', 'approved', 'denied', 'resolved')`,
    ),
    check(
      'warranty_claims_resolution_check',
      sql`(${t.status} = 'resolved') = (${t.resolution} IS NOT NULL)
        AND (${t.resolution} IS NULL OR ${t.resolution} IN ('repaired', 'replaced', 'credited', 'none'))`,
    ),
  ],
);

// ---- Service plans and agreements ----

/**
 * A maintenance plan the company sells ("Care Plus: 2 visits a year, $299"): how many visits,
 * the yearly price and what each visit covers. Changing a plan never changes agreements already
 * signed up, which keep a copy.
 */
export const servicePlans = pgTable(
  'service_plans',
  {
    id: uuid('id').primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    name: text('name').notNull(),
    description: text('description'),
    visitsPerYear: integer('visits_per_year').notNull(),
    /** For one term, in the company's currency. */
    priceCents: integer('price_cents').notNull(),
    termMonths: integer('term_months').notNull().default(12),
    /** What the crew does on every visit; copied into each visit's checklist. */
    checklist: text('checklist')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    active: boolean('active').notNull().default(true),
    ...businessColumns(),
  },
  (t) => [
    unique('service_plans_company_id_key').on(t.companyId, t.id),
    check(
      'service_plans_numbers_check',
      sql`${t.visitsPerYear} BETWEEN 1 AND 12 AND ${t.priceCents} >= 0
        AND ${t.termMonths} BETWEEN 1 AND 60 AND cardinality(${t.checklist}) <= 50`,
    ),
  ],
);

/**
 * - active: in its term; visits come due
 * - cancelled: stopped by the company or the client; final
 * - expired: the term ended without renewal; final
 */
export const SERVICE_AGREEMENT_STATUSES = ['active', 'cancelled', 'expired'] as const;
export type ServiceAgreementStatus = (typeof SERVICE_AGREEMENT_STATUSES)[number];

/**
 * A client's sign-up to a service plan for one property: the plan as it was (name, visits, price,
 * checklist), the current term and when the next maintenance visit is due. Renews by itself at
 * the end of each term unless auto-renew is off. One active agreement per property.
 */
export const serviceAgreements = pgTable(
  'service_agreements',
  {
    id: uuid('id').primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    propertyId: uuid('property_id').notNull(),
    /** The job whose lighting it looks after; invoices for the plan hang off it. */
    projectId: uuid('project_id').notNull(),
    customerId: uuid('customer_id'),
    planId: uuid('plan_id').notNull(),
    planName: text('plan_name').notNull(),
    visitsPerYear: integer('visits_per_year').notNull(),
    priceCents: integer('price_cents').notNull(),
    currency: text('currency').notNull(),
    termMonths: integer('term_months').notNull(),
    checklist: text('checklist')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    status: text('status').$type<ServiceAgreementStatus>().notNull().default('active'),
    startsOn: date('starts_on', { mode: 'string' }).notNull(),
    /** The term counts from 1; each renewal adds one. */
    term: integer('term').notNull().default(1),
    termStartsOn: date('term_starts_on', { mode: 'string' }).notNull(),
    termEndsOn: date('term_ends_on', { mode: 'string' }).notNull(),
    autoRenew: boolean('auto_renew').notNull().default(true),
    nextVisitDueOn: date('next_visit_due_on', { mode: 'string' }),
    /** The invoice for the current term, drafted when the term starts. */
    invoiceId: uuid('invoice_id'),
    notes: text('notes'),
    endedAt: timestamptz('ended_at'),
    endReason: text('end_reason'),
    ...businessColumns(),
  },
  (t) => [
    unique('service_agreements_company_id_key').on(t.companyId, t.id),
    uniqueIndex('service_agreements_active_key')
      .on(t.companyId, t.propertyId)
      .where(sql`${t.status} = 'active'`),
    foreignKey({
      name: 'service_agreements_property_fk',
      columns: [t.companyId, t.propertyId],
      foreignColumns: [properties.companyId, properties.id],
    }),
    foreignKey({
      name: 'service_agreements_project_fk',
      columns: [t.companyId, t.projectId],
      foreignColumns: [projects.companyId, projects.id],
    }),
    foreignKey({
      name: 'service_agreements_customer_fk',
      columns: [t.companyId, t.customerId],
      foreignColumns: [customers.companyId, customers.id],
    }),
    foreignKey({
      name: 'service_agreements_plan_fk',
      columns: [t.companyId, t.planId],
      foreignColumns: [servicePlans.companyId, servicePlans.id],
    }),
    foreignKey({
      name: 'service_agreements_invoice_fk',
      columns: [t.companyId, t.invoiceId],
      foreignColumns: [invoices.companyId, invoices.id],
    }),
    index('service_agreements_next_visit_idx')
      .on(t.companyId, t.nextVisitDueOn)
      .where(sql`${t.status} = 'active'`),
    index('service_agreements_term_end_idx')
      .on(t.companyId, t.termEndsOn)
      .where(sql`${t.status} = 'active'`),
    check(
      'service_agreements_status_check',
      sql`${t.status} IN ('active', 'cancelled', 'expired')`,
    ),
    check(
      'service_agreements_numbers_check',
      sql`${t.visitsPerYear} BETWEEN 1 AND 12 AND ${t.priceCents} >= 0
        AND ${t.termMonths} BETWEEN 1 AND 60 AND ${t.term} >= 1
        AND ${t.termEndsOn} > ${t.termStartsOn}`,
    ),
    check('service_agreements_ended_check', sql`(${t.status} = 'active') = (${t.endedAt} IS NULL)`),
  ],
);

// ---- Service visits ----

/**
 * - maintenance: a visit the service agreement owes (cleaning, trimming, re-aiming)
 * - repair: the client called with a problem
 * - warranty: replacing or fixing something under warranty
 */
export const SERVICE_VISIT_KINDS = ['maintenance', 'repair', 'warranty'] as const;
export type ServiceVisitKind = (typeof SERVICE_VISIT_KINDS)[number];

/**
 * - open: needs doing; booked once it has an appointment
 * - completed: done, report made; final
 * - cancelled: final
 */
export const SERVICE_VISIT_STATUSES = ['open', 'completed', 'cancelled'] as const;
export type ServiceVisitStatus = (typeof SERVICE_VISIT_STATUSES)[number];

/** One step of a visit's checklist ("Clean lenses"), ticked on site. */
export interface VisitChecklistItem {
  id: string;
  title: string;
  done: boolean;
  note: string | null;
}

/**
 * A trip to a client's property after the install: a maintenance visit an agreement owes, a
 * repair call or warranty work. Booked as an appointment of type service_visit; the crew ticks
 * the checklist, logs what they did to each asset, and completing it makes the visit report the
 * client gets.
 */
export const serviceVisits = pgTable(
  'service_visits',
  {
    id: uuid('id').primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    propertyId: uuid('property_id').notNull(),
    /** The job whose lighting it looks after (the report hangs off it). */
    projectId: uuid('project_id').notNull(),
    agreementId: uuid('agreement_id'),
    kind: text('kind').$type<ServiceVisitKind>().notNull(),
    status: text('status').$type<ServiceVisitStatus>().notNull().default('open'),
    title: text('title').notNull(),
    /** When the agreement wants it done by (maintenance visits). */
    dueOn: date('due_on', { mode: 'string' }),
    /** The latest booking. */
    appointmentId: uuid('appointment_id'),
    checklist: jsonb('checklist').$type<VisitChecklistItem[]>().notNull().default([]),
    notes: text('notes'),
    /** What the crew found and did, in words for the client; goes on the report. */
    summary: text('summary'),
    completedAt: timestamptz('completed_at'),
    completedBy: uuid('completed_by'),
    cancelReason: text('cancel_reason'),
    /** The visit report, made when it is completed. */
    documentId: uuid('document_id'),
    sendReport: boolean('send_report').notNull().default(true),
    reportSentAt: timestamptz('report_sent_at'),
    ...businessColumns(),
  },
  (t) => [
    unique('service_visits_company_id_key').on(t.companyId, t.id),
    foreignKey({
      name: 'service_visits_property_fk',
      columns: [t.companyId, t.propertyId],
      foreignColumns: [properties.companyId, properties.id],
    }),
    foreignKey({
      name: 'service_visits_project_fk',
      columns: [t.companyId, t.projectId],
      foreignColumns: [projects.companyId, projects.id],
    }),
    foreignKey({
      name: 'service_visits_agreement_fk',
      columns: [t.companyId, t.agreementId],
      foreignColumns: [serviceAgreements.companyId, serviceAgreements.id],
    }),
    foreignKey({
      name: 'service_visits_appointment_fk',
      columns: [t.companyId, t.appointmentId],
      foreignColumns: [appointments.companyId, appointments.id],
    }),
    foreignKey({
      name: 'service_visits_document_fk',
      columns: [t.companyId, t.documentId],
      foreignColumns: [documents.companyId, documents.id],
    }),
    // One open maintenance visit per agreement: the reminder scan makes it, once.
    uniqueIndex('service_visits_open_maintenance_key')
      .on(t.agreementId)
      .where(sql`${t.status} = 'open' AND ${t.kind} = 'maintenance'`),
    index('service_visits_company_status_idx').on(t.companyId, t.status, t.dueOn),
    index('service_visits_property_idx').on(t.propertyId, t.createdAt),
    index('service_visits_appointment_idx').on(t.appointmentId),
    index('service_visits_document_idx').on(t.documentId),
    check('service_visits_kind_check', sql`${t.kind} IN ('maintenance', 'repair', 'warranty')`),
    check('service_visits_status_check', sql`${t.status} IN ('open', 'completed', 'cancelled')`),
    check(
      'service_visits_completed_check',
      sql`${t.status} <> 'completed' OR (${t.completedAt} IS NOT NULL AND ${t.documentId} IS NOT NULL)`,
    ),
  ],
);

/**
 * What the crew did to one asset on a visit (or to the system as a whole when asset_id is
 * null). Replacing or removing an asset through the register logs an item here too.
 */
export const VISIT_ACTIONS = [
  'checked',
  'cleaned',
  'adjusted',
  'lamp_replaced',
  'repaired',
  'replaced',
  'removed',
  'added',
  'other',
] as const;
export type VisitAction = (typeof VISIT_ACTIONS)[number];

export const serviceVisitItems = pgTable(
  'service_visit_items',
  {
    id: uuid('id').primaryKey(),
    companyId: uuid('company_id').notNull(),
    visitId: uuid('visit_id').notNull(),
    assetId: uuid('asset_id'),
    action: text('action').$type<VisitAction>().notNull(),
    notes: text('notes'),
    ...businessColumns(),
  },
  (t) => [
    foreignKey({
      name: 'service_visit_items_visit_fk',
      columns: [t.companyId, t.visitId],
      foreignColumns: [serviceVisits.companyId, serviceVisits.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'service_visit_items_asset_fk',
      columns: [t.companyId, t.assetId],
      foreignColumns: [installedAssets.companyId, installedAssets.id],
    }),
    index('service_visit_items_visit_idx').on(t.visitId, t.createdAt),
    index('service_visit_items_asset_idx').on(t.assetId, t.createdAt),
    check(
      'service_visit_items_action_check',
      sql`${t.action} IN ('checked', 'cleaned', 'adjusted', 'lamp_replaced', 'repaired', 'replaced', 'removed', 'added', 'other')`,
    ),
  ],
);

// ---- Reminders ----

/**
 * - visit_due: an agreement's next maintenance visit is coming up (opens the visit)
 * - warranty_ending: warranties at a property without a service plan end soon (a chance to sell one)
 * - renewal_due: an agreement's term ends soon
 * - term_ended: an agreement's term is over (renew it, or let it expire)
 */
export const CARE_REMINDER_KINDS = [
  'visit_due',
  'warranty_ending',
  'renewal_due',
  'term_ended',
] as const;
export type CareReminderKind = (typeof CARE_REMINDER_KINDS)[number];

/**
 * Each reminder the worker has queued, so it goes once: one per kind, target (agreement or
 * property) and date. Written by the worker's scan (system role); the app can only read it.
 */
export const careReminders = pgTable(
  'care_reminders',
  {
    id: uuid('id').primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    kind: text('kind').$type<CareReminderKind>().notNull(),
    targetId: uuid('target_id').notNull(),
    dueOn: date('due_on', { mode: 'string' }).notNull(),
    jobId: uuid('job_id'),
    queuedAt: timestamptz('queued_at').notNull().defaultNow(),
  },
  (t) => [
    unique('care_reminders_key').on(t.companyId, t.kind, t.targetId, t.dueOn),
    check(
      'care_reminders_kind_check',
      sql`${t.kind} IN ('visit_due', 'warranty_ending', 'renewal_due', 'term_ended')`,
    ),
  ],
);
