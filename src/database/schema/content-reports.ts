import { sql } from 'drizzle-orm';
import { check, foreignKey, index, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

import { businessColumns, timestamptz } from './columns.js';
import { companies } from './companies.js';
import { projects } from './projects.js';
import { renders } from './rendering.js';
import { designVideos } from './videos.js';

/**
 * Why someone reports an AI image or video. All but the last two are about harmful content;
 * `inaccurate` (lights in the wrong place, the house changed) feeds render quality.
 */
export const REPORT_REASONS = [
  'sexual',
  'violent',
  'hateful',
  'illegal_or_dangerous',
  'real_person',
  'inaccurate',
  'other',
] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];

export const REPORT_STATUSES = ['open', 'resolved'] as const;
export type ReportStatus = (typeof REPORT_STATUSES)[number];

/** removed: the image or video was taken down. kept: reviewed, and it stays. */
export const REPORT_OUTCOMES = ['removed', 'kept'] as const;
export type ReportOutcome = (typeof REPORT_OUTCOMES)[number];

/**
 * A user's report of something the AI made: a night render or a design video. Nechtr staff review
 * the open ones across companies (/v1/admin/content-reports). `created_by` is who reported it.
 */
export const contentReports = pgTable(
  'content_reports',
  {
    id: uuid('id').primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    projectId: uuid('project_id').notNull(),
    /** Exactly one of the two is set. */
    renderId: uuid('render_id'),
    videoId: uuid('video_id'),
    reason: text('reason').$type<ReportReason>().notNull(),
    details: text('details'),
    status: text('status').$type<ReportStatus>().notNull().default('open'),
    outcome: text('outcome').$type<ReportOutcome>(),
    /** For staff only; never shown to the company. */
    staffNote: text('staff_note'),
    resolvedBy: uuid('resolved_by'),
    resolvedAt: timestamptz('resolved_at'),
    ...businessColumns(),
  },
  (t) => [
    foreignKey({
      name: 'content_reports_project_fk',
      columns: [t.companyId, t.projectId],
      foreignColumns: [projects.companyId, projects.id],
    }),
    foreignKey({
      name: 'content_reports_render_fk',
      columns: [t.companyId, t.renderId],
      foreignColumns: [renders.companyId, renders.id],
    }),
    foreignKey({
      name: 'content_reports_video_fk',
      columns: [t.companyId, t.videoId],
      foreignColumns: [designVideos.companyId, designVideos.id],
    }),
    // One open report per person and item; reporting again returns the first.
    uniqueIndex('content_reports_open_key')
      .on(t.createdBy, sql`coalesce(${t.renderId}, ${t.videoId})`)
      .where(sql`${t.status} = 'open'`),
    index('content_reports_status_idx').on(t.status, t.createdAt.desc()),
    check('content_reports_target_check', sql`num_nonnulls(${t.renderId}, ${t.videoId}) = 1`),
    check(
      'content_reports_reason_check',
      sql`${t.reason} IN ('sexual', 'violent', 'hateful', 'illegal_or_dangerous', 'real_person', 'inaccurate', 'other')`,
    ),
    check(
      'content_reports_state_check',
      sql`(${t.status} = 'open' AND ${t.outcome} IS NULL)
        OR (${t.status} = 'resolved' AND ${t.outcome} IN ('removed', 'kept'))`,
    ),
  ],
);
