import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  foreignKey,
  index,
  pgTable,
  text,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import { businessColumns, timestamptz } from './columns.js';
import { companies } from './companies.js';
import { mediaAssets } from './media.js';
import { projects } from './projects.js';

/**
 * - active: Nechtr can read the CompanyCam account
 * - needs_reconnect: CompanyCam no longer accepts the tokens; someone has to connect again
 * - disconnected: let go by the company; the tokens are gone, the row and project links stay
 */
export const COMPANYCAM_CONNECTION_STATUSES = [
  'active',
  'needs_reconnect',
  'disconnected',
] as const;
export type CompanyCamConnectionStatus = (typeof COMPANYCAM_CONNECTION_STATUSES)[number];

/**
 * A contractor company's CompanyCam account, connected with OAuth. One per company. Tokens are
 * encrypted by the API before they are stored (`SecretBox`).
 */
export const companycamConnections = pgTable(
  'companycam_connections',
  {
    id: uuid('id').primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    status: text('status').$type<CompanyCamConnectionStatus>().notNull().default('active'),
    /** The CompanyCam company the account belongs to. */
    externalCompanyId: text('external_company_id').notNull(),
    externalCompanyName: text('external_company_name').notNull(),
    accessTokenSealed: text('access_token_sealed'),
    refreshTokenSealed: text('refresh_token_sealed'),
    tokenExpiresAt: timestamptz('token_expires_at'),
    /** The webhook CompanyCam calls on new photos. Null when the API has no public https address. */
    webhookId: text('webhook_id'),
    webhookTokenSealed: text('webhook_token_sealed'),
    connectedAt: timestamptz('connected_at').notNull().defaultNow(),
    ...businessColumns(),
  },
  (t) => [
    unique('companycam_connections_company_key').on(t.companyId),
    check(
      'companycam_connections_status_check',
      sql`${t.status} IN ('active', 'needs_reconnect', 'disconnected')`,
    ),
    check(
      'companycam_connections_tokens_check',
      sql`${t.status} <> 'active' OR (${t.accessTokenSealed} IS NOT NULL AND ${t.refreshTokenSealed} IS NOT NULL AND ${t.tokenExpiresAt} IS NOT NULL)`,
    ),
  ],
);

/** The CompanyCam project whose photos come into a Nechtr project. At most one each. */
export const companycamProjectLinks = pgTable(
  'companycam_project_links',
  {
    id: uuid('id').primaryKey(),
    companyId: uuid('company_id').notNull(),
    projectId: uuid('project_id').notNull(),
    externalProjectId: text('external_project_id').notNull(),
    /** Name, address and web page as CompanyCam had them when the project was linked. */
    externalName: text('external_name').notNull(),
    externalAddress: text('external_address'),
    externalUrl: text('external_url'),
    /** Bring in new photos by themselves, not only when someone asks. */
    autoSync: boolean('auto_sync').notNull().default(true),
    syncJobId: uuid('sync_job_id'),
    lastQueuedAt: timestamptz('last_queued_at'),
    lastSyncedAt: timestamptz('last_synced_at'),
    /** Why the last sync did not finish. Cleared by the next good one. */
    lastError: text('last_error'),
    ...businessColumns(),
  },
  (t) => [
    unique('companycam_project_links_project_key').on(t.projectId),
    foreignKey({
      name: 'companycam_project_links_project_fk',
      columns: [t.companyId, t.projectId],
      foreignColumns: [projects.companyId, projects.id],
    }),
    // A webhook names the CompanyCam project.
    index('companycam_project_links_external_idx').on(t.companyId, t.externalProjectId),
    index('companycam_project_links_scan_idx')
      .on(t.lastQueuedAt)
      .where(sql`${t.autoSync}`),
  ],
);

export const COMPANYCAM_SKIP_REASONS = ['unsupported_type', 'too_large'] as const;
export type CompanyCamSkipReason = (typeof COMPANYCAM_SKIP_REASONS)[number];

/**
 * Every CompanyCam photo a project has taken in, so a photo is never imported twice. A photo
 * Nechtr can't use is kept here too, with the reason and no media.
 */
export const companycamPhotos = pgTable(
  'companycam_photos',
  {
    id: uuid('id').primaryKey(),
    companyId: uuid('company_id').notNull(),
    projectId: uuid('project_id').notNull(),
    externalPhotoId: text('external_photo_id').notNull(),
    mediaId: uuid('media_id'),
    skipReason: text('skip_reason').$type<CompanyCamSkipReason>(),
    takenBy: text('taken_by'),
    capturedAt: timestamptz('captured_at'),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('companycam_photos_photo_key').on(t.projectId, t.externalPhotoId),
    foreignKey({
      name: 'companycam_photos_project_fk',
      columns: [t.companyId, t.projectId],
      foreignColumns: [projects.companyId, projects.id],
    }),
    foreignKey({
      name: 'companycam_photos_media_fk',
      columns: [t.companyId, t.mediaId],
      foreignColumns: [mediaAssets.companyId, mediaAssets.id],
    }),
    check(
      'companycam_photos_outcome_check',
      sql`(${t.mediaId} IS NULL) = (${t.skipReason} IS NOT NULL)`,
    ),
    check(
      'companycam_photos_skip_reason_check',
      sql`${t.skipReason} IS NULL OR ${t.skipReason} IN ('unsupported_type', 'too_large')`,
    ),
  ],
);
