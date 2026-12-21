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
} from 'drizzle-orm/pg-core';

import { fixtures } from './catalog.js';
import { businessColumns, timestamptz } from './columns.js';
import { companies } from './companies.js';
import { installJobs } from './installs.js';
import { projects } from './projects.js';

/** One setting the client should know: "Transformer 1 timer: dusk to 11 PM". */
export interface HandoverControl {
  name: string;
  setting: string;
}

/**
 * - open: the walkthrough is under way (aiming, punch list)
 * - completed: the client signed off and the handover pack was made; final
 */
export const HANDOVER_STATUSES = ['open', 'completed'] as const;
export type HandoverStatus = (typeof HANDOVER_STATUSES)[number];

/**
 * Handing the finished lighting over to the client: the night walkthrough where each fixture is
 * aimed and dimmed, the punch list of small fixes, the client's sign-off and the handover pack
 * PDF (as-built plan, fixtures with warranties, timer and zone settings, care guide, photos).
 * One per project.
 */
export const handovers = pgTable(
  'handovers',
  {
    id: uuid('id').primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    projectId: uuid('project_id').notNull(),
    installJobId: uuid('install_job_id').notNull(),
    status: text('status').$type<HandoverStatus>().notNull().default('open'),
    /** Timer, photocell and zone settings, as the client will see them in the pack. */
    controls: jsonb('controls').$type<HandoverControl[]>().notNull().default([]),
    notes: text('notes'),
    completedAt: timestamptz('completed_at'),
    completedBy: uuid('completed_by'),
    /** The handover pack, made when the client signs off. */
    documentId: uuid('document_id'),
    /** Send the pack to the client once it is ready. */
    sendPack: boolean('send_pack').notNull().default(true),
    packSentAt: timestamptz('pack_sent_at'),
    ...businessColumns(),
  },
  (t) => [
    unique('handovers_company_id_key').on(t.companyId, t.id),
    unique('handovers_project_key').on(t.companyId, t.projectId),
    foreignKey({
      name: 'handovers_project_fk',
      columns: [t.companyId, t.projectId],
      foreignColumns: [projects.companyId, projects.id],
    }),
    foreignKey({
      name: 'handovers_install_job_fk',
      columns: [t.companyId, t.installJobId],
      foreignColumns: [installJobs.companyId, installJobs.id],
    }),
    index('handovers_document_idx').on(t.documentId),
    check('handovers_status_check', sql`${t.status} IN ('open', 'completed')`),
    check(
      'handovers_completed_check',
      sql`${t.status} <> 'completed' OR (${t.completedAt} IS NOT NULL AND ${t.documentId} IS NOT NULL)`,
    ),
  ],
);

/**
 * How one fixture of the plan was set at the night walkthrough: where it points, the beam, how
 * bright, which lamp. One row per plan fixture; setting it again replaces it. The plan fixture id
 * has no foreign key so the log survives a later change to the plan.
 */
export const fixtureAiming = pgTable(
  'fixture_aiming',
  {
    id: uuid('id').primaryKey(),
    companyId: uuid('company_id').notNull(),
    handoverId: uuid('handover_id').notNull(),
    planFixtureId: uuid('plan_fixture_id').notNull(),
    fixtureId: uuid('fixture_id').references(() => fixtures.id),
    /** The plan's label, kept for the pack ("Oak, north side"). */
    label: text('label'),
    /** Compass-style direction on the plan, 0-359. */
    aimDeg: integer('aim_deg'),
    /** Beam spread chosen (lens or setting), in degrees. */
    beamDeg: doublePrecision('beam_deg'),
    /** Dimmer setting, 1-100. */
    brightnessPct: integer('brightness_pct'),
    lamp: text('lamp'),
    colorTempK: integer('color_temp_k'),
    notes: text('notes'),
    ...businessColumns(),
  },
  (t) => [
    unique('fixture_aiming_fixture_key').on(t.handoverId, t.planFixtureId),
    foreignKey({
      name: 'fixture_aiming_handover_fk',
      columns: [t.companyId, t.handoverId],
      foreignColumns: [handovers.companyId, handovers.id],
    }).onDelete('cascade'),
    check(
      'fixture_aiming_values_check',
      sql`(${t.aimDeg} IS NULL OR ${t.aimDeg} BETWEEN 0 AND 359)
        AND (${t.beamDeg} IS NULL OR (${t.beamDeg} > 0 AND ${t.beamDeg} <= 180))
        AND (${t.brightnessPct} IS NULL OR (${t.brightnessPct} BETWEEN 1 AND 100))
        AND (${t.colorTempK} IS NULL OR (${t.colorTempK} BETWEEN 1000 AND 10000))`,
    ),
  ],
);

export const PUNCH_ITEM_STATUSES = ['open', 'done'] as const;
export type PunchItemStatus = (typeof PUNCH_ITEM_STATUSES)[number];

/** A small fix found at the walkthrough ("re-aim the oak uplight", "replace a cracked lens"). */
export const punchItems = pgTable(
  'punch_items',
  {
    id: uuid('id').primaryKey(),
    companyId: uuid('company_id').notNull(),
    handoverId: uuid('handover_id').notNull(),
    title: text('title').notNull(),
    notes: text('notes'),
    status: text('status').$type<PunchItemStatus>().notNull().default('open'),
    doneAt: timestamptz('done_at'),
    doneBy: uuid('done_by'),
    ...businessColumns(),
  },
  (t) => [
    index('punch_items_handover_idx').on(t.handoverId, t.createdAt),
    foreignKey({
      name: 'punch_items_handover_fk',
      columns: [t.companyId, t.handoverId],
      foreignColumns: [handovers.companyId, handovers.id],
    }).onDelete('cascade'),
    check('punch_items_status_check', sql`${t.status} IN ('open', 'done')`),
    check('punch_items_done_check', sql`${t.status} <> 'done' OR ${t.doneAt} IS NOT NULL`),
  ],
);

/**
 * The client's sign-off at the end of the walkthrough, on the crew's phone or tablet: who
 * signed, the words they agreed to, a hash of exactly what they signed off (fixtures, settings,
 * punch list) and when. Written once, never changed.
 */
export const handoverSignoffs = pgTable(
  'handover_signoffs',
  {
    id: uuid('id').primaryKey(),
    companyId: uuid('company_id').notNull(),
    handoverId: uuid('handover_id').notNull(),
    signerName: text('signer_name').notNull(),
    signerEmail: text('signer_email'),
    method: text('method').$type<'typed' | 'drawn'>().notNull(),
    /** Base64 PNG of a drawn signature. */
    signaturePng: text('signature_png'),
    consentText: text('consent_text').notNull(),
    /** SHA-256 of the walkthrough summary they saw, so the pack can be checked against it. */
    summarySha256: text('summary_sha256').notNull(),
    /** Punch items still open when they signed (they accepted them as follow-ups). */
    openPunchItems: integer('open_punch_items').notNull().default(0),
    /** The team member whose device the client signed on. */
    signedBy: uuid('signed_by').notNull(),
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    signedAt: timestamptz('signed_at').notNull().defaultNow(),
  },
  (t) => [
    unique('handover_signoffs_handover_key').on(t.handoverId),
    foreignKey({
      name: 'handover_signoffs_handover_fk',
      columns: [t.companyId, t.handoverId],
      foreignColumns: [handovers.companyId, handovers.id],
    }),
    check('handover_signoffs_method_check', sql`${t.method} IN ('typed', 'drawn')`),
  ],
);
