import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  smallint,
  text,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import { installedAssets } from './care.js';
import { businessColumns, timestamptz } from './columns.js';
import { companies } from './companies.js';
import { properties } from './customers.js';
import { projects } from './projects.js';

// ---- Controllers ----

/**
 * - linked: the company runs it through Nechtr
 * - unlinked: let go (client moved, hardware replaced); kept for the history
 */
export const CONTROLLER_STATUSES = ['linked', 'unlinked'] as const;
export type ControllerStatus = (typeof CONTROLLER_STATUSES)[number];

/** What the last status check found. unknown until the first one answers. */
export const CONTROLLER_CONNECTIONS = ['unknown', 'online', 'offline'] as const;
export type ControllerConnection = (typeof CONTROLLER_CONNECTIONS)[number];

/**
 * Whether the controller runs the schedules saved here:
 * - none: no schedules saved yet
 * - pending: changed here, on its way to the controller
 * - synced: the controller has them
 * - failed: the controller did not take them (see schedule_sync_error)
 */
export const SCHEDULE_SYNC_STATES = ['none', 'pending', 'synced', 'failed'] as const;
export type ScheduleSyncState = (typeof SCHEDULE_SYNC_STATES)[number];

/**
 * A client's smart lighting controller (a Pollinator hub, a brand's Wi-Fi transformer or timer),
 * linked through its maker's cloud so the company can see it is online, switch zones and push
 * schedules. One row per time it was linked; the hardware itself is in the asset register.
 */
export const lightingControllers = pgTable(
  'lighting_controllers',
  {
    id: uuid('id').primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    propertyId: uuid('property_id').notNull(),
    /** The job that put it in, if any. Its lighting plan's zones can be matched to channels. */
    projectId: uuid('project_id'),
    /** The controller in the property's asset register. */
    assetId: uuid('asset_id'),
    /** The adapter that talks to it ("fake", later "pollinator" or a brand). */
    provider: text('provider').notNull(),
    /** The device's id in the provider's cloud. */
    externalId: text('external_id').notNull(),
    serialNumber: text('serial_number').notNull(),
    name: text('name').notNull(),
    model: text('model'),
    firmware: text('firmware'),
    /** The controller's own clock zone (IANA); schedules run in it. */
    timezone: text('timezone').notNull(),
    status: text('status').$type<ControllerStatus>().notNull().default('linked'),
    connection: text('connection').$type<ControllerConnection>().notNull().default('unknown'),
    lastSeenAt: timestamptz('last_seen_at'),
    lastCheckedAt: timestamptz('last_checked_at'),
    /** Since when it has been offline; cleared when it answers again. */
    offlineSince: timestamptz('offline_since'),
    scheduleSync: text('schedule_sync').$type<ScheduleSyncState>().notNull().default('none'),
    scheduleSyncError: text('schedule_sync_error'),
    schedulesSyncedAt: timestamptz('schedules_synced_at'),
    linkedAt: timestamptz('linked_at').notNull().defaultNow(),
    unlinkedAt: timestamptz('unlinked_at'),
    unlinkReason: text('unlink_reason'),
    notes: text('notes'),
    ...businessColumns(),
  },
  (t) => [
    unique('lighting_controllers_company_id_key').on(t.companyId, t.id),
    // One company runs a device at a time, across all companies (the index ignores RLS).
    uniqueIndex('lighting_controllers_device_key')
      .on(t.provider, t.externalId)
      .where(sql`${t.status} = 'linked'`),
    foreignKey({
      name: 'lighting_controllers_property_fk',
      columns: [t.companyId, t.propertyId],
      foreignColumns: [properties.companyId, properties.id],
    }),
    foreignKey({
      name: 'lighting_controllers_project_fk',
      columns: [t.companyId, t.projectId],
      foreignColumns: [projects.companyId, projects.id],
    }),
    foreignKey({
      name: 'lighting_controllers_asset_fk',
      columns: [t.companyId, t.assetId],
      foreignColumns: [installedAssets.companyId, installedAssets.id],
    }),
    index('lighting_controllers_property_idx').on(t.propertyId, t.linkedAt),
    // The status scan: linked controllers by when they were last checked.
    index('lighting_controllers_check_idx')
      .on(t.lastCheckedAt)
      .where(sql`${t.status} = 'linked'`),
    check('lighting_controllers_provider_check', sql`${t.provider} ~ '^[a-z][a-z0-9_]{1,31}$'`),
    check('lighting_controllers_status_check', sql`${t.status} IN ('linked', 'unlinked')`),
    check(
      'lighting_controllers_connection_check',
      sql`${t.connection} IN ('unknown', 'online', 'offline')`,
    ),
    check(
      'lighting_controllers_sync_check',
      sql`${t.scheduleSync} IN ('none', 'pending', 'synced', 'failed')`,
    ),
    check(
      'lighting_controllers_unlinked_check',
      sql`(${t.status} = 'unlinked') = (${t.unlinkedAt} IS NOT NULL)`,
    ),
  ],
);

// ---- Zones ----

/**
 * One switched output of a controller (a channel, a transformer leg), named the way the client
 * knows it ("Front yard") and optionally matched to a zone of the job's lighting plan. Holds the
 * last state the controller reported.
 */
export const controllerZones = pgTable(
  'controller_zones',
  {
    id: uuid('id').primaryKey(),
    companyId: uuid('company_id').notNull(),
    controllerId: uuid('controller_id').notNull(),
    /** The provider's channel number, from 1. */
    channel: smallint('channel').notNull(),
    name: text('name').notNull(),
    /** A plan_zones row of the controller's project (no FK: plans can be redrawn). */
    planZoneId: uuid('plan_zone_id'),
    dimmable: boolean('dimmable').notNull().default(false),
    isOn: boolean('is_on'),
    /** 0 to 100; null for a zone that only switches, or before the first report. */
    level: smallint('level'),
    stateAt: timestamptz('state_at'),
    ...businessColumns(),
  },
  (t) => [
    unique('controller_zones_company_id_key').on(t.companyId, t.id),
    unique('controller_zones_channel_key').on(t.controllerId, t.channel),
    foreignKey({
      name: 'controller_zones_controller_fk',
      columns: [t.companyId, t.controllerId],
      foreignColumns: [lightingControllers.companyId, lightingControllers.id],
    }).onDelete('cascade'),
    check('controller_zones_channel_check', sql`${t.channel} BETWEEN 1 AND 64`),
    check('controller_zones_level_check', sql`${t.level} IS NULL OR ${t.level} BETWEEN 0 AND 100`),
  ],
);

// ---- Schedules ----

/**
 * When a schedule switches:
 * - time: at a clock time (on_time / off_time, "HH:MM")
 * - sunset, sunrise: at the sun's time at the property, moved by an offset in minutes
 */
export const SCHEDULE_TRIGGERS = ['time', 'sunset', 'sunrise'] as const;
export type ScheduleTrigger = (typeof SCHEDULE_TRIGGERS)[number];

/**
 * A weekly program for some or all zones: on at one trigger, off at another, at a level. Saved
 * here, then pushed to the controller, which runs it on its own (so it keeps working offline).
 */
export const controllerSchedules = pgTable(
  'controller_schedules',
  {
    id: uuid('id').primaryKey(),
    companyId: uuid('company_id').notNull(),
    controllerId: uuid('controller_id').notNull(),
    name: text('name').notNull(),
    active: boolean('active').notNull().default(true),
    /** Days it starts on, 0 = Sunday to 6 = Saturday. */
    days: smallint('days').array().notNull(),
    onTrigger: text('on_trigger').$type<ScheduleTrigger>().notNull(),
    onTime: text('on_time'),
    onOffsetMinutes: integer('on_offset_minutes').notNull().default(0),
    offTrigger: text('off_trigger').$type<ScheduleTrigger>().notNull(),
    offTime: text('off_time'),
    offOffsetMinutes: integer('off_offset_minutes').notNull().default(0),
    /** For dimmable zones; others just switch on. */
    level: smallint('level').notNull().default(100),
    /** The zones it runs; empty means all of them. */
    zoneIds: uuid('zone_ids')
      .array()
      .notNull()
      .default(sql`'{}'::uuid[]`),
    ...businessColumns(),
  },
  (t) => [
    unique('controller_schedules_company_id_key').on(t.companyId, t.id),
    foreignKey({
      name: 'controller_schedules_controller_fk',
      columns: [t.companyId, t.controllerId],
      foreignColumns: [lightingControllers.companyId, lightingControllers.id],
    }).onDelete('cascade'),
    index('controller_schedules_controller_idx').on(t.controllerId, t.createdAt),
    check(
      'controller_schedules_trigger_check',
      sql`${t.onTrigger} IN ('time', 'sunset', 'sunrise') AND ${t.offTrigger} IN ('time', 'sunset', 'sunrise')
        AND (${t.onTrigger} = 'time') = (${t.onTime} IS NOT NULL)
        AND (${t.offTrigger} = 'time') = (${t.offTime} IS NOT NULL)
        AND (${t.onTime} IS NULL OR ${t.onTime} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$')
        AND (${t.offTime} IS NULL OR ${t.offTime} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$')
        AND ${t.onOffsetMinutes} BETWEEN -240 AND 240 AND ${t.offOffsetMinutes} BETWEEN -240 AND 240`,
    ),
    check(
      'controller_schedules_days_check',
      sql`cardinality(${t.days}) BETWEEN 1 AND 7 AND ${t.days} <@ ARRAY[0,1,2,3,4,5,6]::smallint[]`,
    ),
    check('controller_schedules_level_check', sql`${t.level} BETWEEN 1 AND 100`),
  ],
);

// ---- Commands ----

/**
 * - set_zones: switch or dim some zones (payload.zones)
 * - all_on, all_off: every zone
 * - sync_schedules: push the saved schedules
 * - refresh: ask for its state now
 */
export const CONTROLLER_COMMAND_KINDS = [
  'set_zones',
  'all_on',
  'all_off',
  'sync_schedules',
  'refresh',
] as const;
export type ControllerCommandKind = (typeof CONTROLLER_COMMAND_KINDS)[number];

export const CONTROLLER_COMMAND_STATUSES = ['queued', 'succeeded', 'failed'] as const;
export type ControllerCommandStatus = (typeof CONTROLLER_COMMAND_STATUSES)[number];

export interface ZoneChange {
  zoneId: string;
  on: boolean;
  level?: number | null;
}

export interface ControllerCommandPayload {
  zones?: ZoneChange[];
  /** all_on: the level for dimmable zones. */
  level?: number;
}

/**
 * Everything sent to a controller, who asked and how it went: the remote-control history of the
 * property. Sent by the worker (`controller.command`), never during the request.
 */
export const controllerCommands = pgTable(
  'controller_commands',
  {
    id: uuid('id').primaryKey(),
    companyId: uuid('company_id').notNull(),
    controllerId: uuid('controller_id').notNull(),
    kind: text('kind').$type<ControllerCommandKind>().notNull(),
    payload: jsonb('payload').$type<ControllerCommandPayload>().notNull().default({}),
    status: text('status').$type<ControllerCommandStatus>().notNull().default('queued'),
    jobId: uuid('job_id'),
    error: text('error'),
    /** Null when the system sent it (a schedule change pushed by itself is still the user's). */
    requestedBy: uuid('requested_by'),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    completedAt: timestamptz('completed_at'),
  },
  (t) => [
    foreignKey({
      name: 'controller_commands_controller_fk',
      columns: [t.companyId, t.controllerId],
      foreignColumns: [lightingControllers.companyId, lightingControllers.id],
    }).onDelete('cascade'),
    index('controller_commands_controller_idx').on(t.controllerId, t.createdAt),
    check(
      'controller_commands_kind_check',
      sql`${t.kind} IN ('set_zones', 'all_on', 'all_off', 'sync_schedules', 'refresh')`,
    ),
    check(
      'controller_commands_status_check',
      sql`${t.status} IN ('queued', 'succeeded', 'failed')`,
    ),
  ],
);
