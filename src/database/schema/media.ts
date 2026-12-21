import { sql } from 'drizzle-orm';
import {
  bigint,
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
import { projects } from './projects.js';

export const MEDIA_KINDS = ['site_photo', 'render', 'video', 'install_photo'] as const;
export type MediaKind = (typeof MEDIA_KINDS)[number];

export const MEDIA_STATUSES = ['pending', 'ready', 'failed'] as const;
export type MediaStatus = (typeof MEDIA_STATUSES)[number];

/**
 * A file in object storage (S3): site photos and install photos the app uploads, and renders and
 * videos the worker produces.
 * The bytes never pass through the API; this row records where they are and whether they arrived.
 */
export const mediaAssets = pgTable(
  'media_assets',
  {
    id: uuid('id').primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    projectId: uuid('project_id').notNull(),
    kind: text('kind').$type<MediaKind>().notNull(),
    status: text('status').$type<MediaStatus>().notNull().default('pending'),
    storageKey: text('storage_key').notNull(),
    contentType: text('content_type').notNull(),
    byteSize: bigint('byte_size', { mode: 'number' }),
    width: integer('width'),
    height: integer('height'),
    filename: text('filename'),
    uploadedAt: timestamptz('uploaded_at'),
    ...businessColumns(),
    deletedAt: timestamptz('deleted_at'),
  },
  (t) => [
    foreignKey({
      name: 'media_assets_project_fk',
      columns: [t.companyId, t.projectId],
      foreignColumns: [projects.companyId, projects.id],
    }),
    unique('media_assets_company_id_key').on(t.companyId, t.id),
    unique('media_assets_storage_key_key').on(t.storageKey),
    index('media_assets_project_idx')
      .on(t.projectId, t.createdAt)
      .where(sql`${t.deletedAt} IS NULL`),
    check(
      'media_assets_kind_check',
      sql`${t.kind} IN ('site_photo', 'render', 'video', 'install_photo')`,
    ),
    check('media_assets_status_check', sql`${t.status} IN ('pending', 'ready', 'failed')`),
  ],
);
