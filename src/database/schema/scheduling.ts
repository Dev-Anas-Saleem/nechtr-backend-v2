import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import { businessColumns, timestamptz } from './columns.js';
import { companies, companyMemberships } from './companies.js';
import { properties } from './customers.js';
import { leads } from './leads.js';
import { projects } from './projects.js';

export const APPOINTMENT_TYPES = [
  'consultation',
  'night_demo',
  'site_survey',
  'install',
  'walkthrough',
  'service_visit',
  'other',
] as const;
export type AppointmentType = (typeof APPOINTMENT_TYPES)[number];

export const APPOINTMENT_STATUSES = ['scheduled', 'completed', 'cancelled', 'no_show'] as const;
export type AppointmentStatus = (typeof APPOINTMENT_STATUSES)[number];

/**
 * A time on the team's calendar at a client's place: the first consultation, a night demo, an
 * install day, the handover walkthrough, a service visit. Built once here; install jobs (phase 7)
 * and service plans (phase 8) add their own appointments.
 */
export const appointments = pgTable(
  'appointments',
  {
    id: uuid('id').primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    type: text('type').$type<AppointmentType>().notNull(),
    status: text('status').$type<AppointmentStatus>().notNull().default('scheduled'),
    /** Shown on calendars. Defaults to the type and the client's name. */
    title: text('title').notNull(),
    startsAt: timestamptz('starts_at').notNull(),
    endsAt: timestamptz('ends_at').notNull(),
    /** Who and where: a lead before they are a client, or a property (and project) after. */
    leadId: uuid('lead_id'),
    propertyId: uuid('property_id'),
    projectId: uuid('project_id'),
    /** Free-text place when it isn't the property (a showroom, a parade of homes booth). */
    location: text('location'),
    notes: text('notes'),
    /** Text or email the homeowner when it is booked, moved or cancelled, and before it. */
    notifyClient: boolean('notify_client').notNull().default(false),
    /** Minutes before the start to remind the homeowner. Null means no reminder. */
    reminderMinutes: integer('reminder_minutes'),
    /** When the reminder is due (start minus reminder minutes); the worker scans for these. */
    reminderDueAt: timestamptz('reminder_due_at'),
    /** Set once the worker has queued the reminder, so it goes once per start time. */
    reminderQueuedAt: timestamptz('reminder_queued_at'),
    cancelReason: text('cancel_reason'),
    ...businessColumns(),
  },
  (t) => [
    unique('appointments_company_id_key').on(t.companyId, t.id),
    foreignKey({
      name: 'appointments_lead_fk',
      columns: [t.companyId, t.leadId],
      foreignColumns: [leads.companyId, leads.id],
    }),
    foreignKey({
      name: 'appointments_property_fk',
      columns: [t.companyId, t.propertyId],
      foreignColumns: [properties.companyId, properties.id],
    }),
    foreignKey({
      name: 'appointments_project_fk',
      columns: [t.companyId, t.projectId],
      foreignColumns: [projects.companyId, projects.id],
    }),
    index('appointments_company_starts_idx').on(t.companyId, t.startsAt),
    index('appointments_lead_idx').on(t.leadId),
    index('appointments_project_idx').on(t.projectId),
    index('appointments_property_idx').on(t.propertyId),
    // The reminder scan: only appointments that still owe a reminder.
    index('appointments_reminder_due_idx')
      .on(t.reminderDueAt)
      .where(
        sql`${t.status} = 'scheduled' AND ${t.reminderDueAt} IS NOT NULL AND ${t.reminderQueuedAt} IS NULL`,
      ),
    check(
      'appointments_type_check',
      sql`${t.type} IN ('consultation', 'night_demo', 'site_survey', 'install', 'walkthrough', 'service_visit', 'other')`,
    ),
    check(
      'appointments_status_check',
      sql`${t.status} IN ('scheduled', 'completed', 'cancelled', 'no_show')`,
    ),
    check(
      'appointments_time_check',
      sql`${t.endsAt} > ${t.startsAt} AND ${t.endsAt} <= ${t.startsAt} + interval '7 days'`,
    ),
    check(
      'appointments_reminder_check',
      sql`${t.reminderMinutes} IS NULL OR ${t.reminderMinutes} BETWEEN 0 AND 20160`,
    ),
  ],
);

/** Team members on an appointment. A member can only be on one scheduled appointment at a time. */
export const appointmentAssignees = pgTable(
  'appointment_assignees',
  {
    companyId: uuid('company_id').notNull(),
    appointmentId: uuid('appointment_id').notNull(),
    userId: uuid('user_id').notNull(),
  },
  (t) => [
    primaryKey({ name: 'appointment_assignees_pkey', columns: [t.appointmentId, t.userId] }),
    foreignKey({
      name: 'appointment_assignees_appointment_fk',
      columns: [t.companyId, t.appointmentId],
      foreignColumns: [appointments.companyId, appointments.id],
    }).onDelete('cascade'),
    // Composite key: only a member of the appointment's company can be assigned.
    foreignKey({
      name: 'appointment_assignees_member_fk',
      columns: [t.companyId, t.userId],
      foreignColumns: [companyMemberships.companyId, companyMemberships.userId],
    }),
    index('appointment_assignees_user_idx').on(t.companyId, t.userId),
  ],
);

/**
 * A secret address a team member pastes into Google Calendar, Outlook or Apple Calendar to see
 * their appointments. Calendar apps can't sign in, so the token in the address is the key; only
 * its SHA-256 is stored.
 */
export const calendarFeeds = pgTable(
  'calendar_feeds',
  {
    id: uuid('id').primaryKey(),
    companyId: uuid('company_id').notNull(),
    userId: uuid('user_id').notNull(),
    tokenHash: text('token_hash').notNull(),
    lastUsedAt: timestamptz('last_used_at'),
    revokedAt: timestamptz('revoked_at'),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: 'calendar_feeds_member_fk',
      columns: [t.companyId, t.userId],
      foreignColumns: [companyMemberships.companyId, companyMemberships.userId],
    }),
    uniqueIndex('calendar_feeds_token_hash_key').on(t.tokenHash),
    // One live feed per member per company; making a new one revokes the old.
    uniqueIndex('calendar_feeds_live_key')
      .on(t.companyId, t.userId)
      .where(sql`${t.revokedAt} IS NULL`),
  ],
);
