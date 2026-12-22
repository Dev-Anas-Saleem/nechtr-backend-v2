import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  index,
  integer,
  pgTable,
  text,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import { businessColumns, timestamptz } from './columns.js';
import { companies } from './companies.js';
import { users } from './identity.js';
import { mediaAssets } from './media.js';
import { projects } from './projects.js';
import { renders } from './rendering.js';

/**
 * A contractor's AI avatar for presentation videos (HeyGen). The avatar and its voice are made in
 * HeyGen (a photo or a short clip of the contractor); Nechtr keeps their ids and who they stand
 * for, so each salesperson can present their own designs.
 */
export const videoPresenters = pgTable(
  'video_presenters',
  {
    id: uuid('id').primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    /** The team member this avatar is of. Null for a company-wide presenter. */
    userId: uuid('user_id').references(() => users.id),
    /** The name the avatar introduces itself with, e.g. "Matthew". */
    name: text('name').notNull(),
    /** HeyGen avatar id (avatar or digital twin look). */
    avatarId: text('avatar_id').notNull(),
    /** HeyGen voice id. Null uses the avatar's own voice. */
    voiceId: text('voice_id'),
    ...businessColumns(),
    archivedAt: timestamptz('archived_at'),
  },
  (t) => [
    unique('video_presenters_company_id_key').on(t.companyId, t.id),
    // One live avatar per team member.
    uniqueIndex('video_presenters_user_key')
      .on(t.companyId, t.userId)
      .where(sql`${t.archivedAt} IS NULL AND ${t.userId} IS NOT NULL`),
  ],
);

/**
 * What kind of design video:
 * - motion: a short clip made from the night render by an image-to-video model (Replicate)
 * - presenter: the contractor's AI avatar presenting the design in front of the render (HeyGen)
 */
export const VIDEO_KINDS = ['motion', 'presenter'] as const;
export type VideoKind = (typeof VIDEO_KINDS)[number];

/**
 * How a motion video moves:
 * - lights_on: starts on the daytime photo and ends on the night render, so the lights come on
 * - night_drift: a slow camera move over the night render
 */
export const MOTION_STYLES = ['lights_on', 'night_drift'] as const;
export type MotionStyle = (typeof MOTION_STYLES)[number];

/**
 * A short video of a design, made from one night render. Like a render, what is sent to the
 * provider (prompt or script) is frozen when it is requested; progress lives in the job and the
 * finished file is a media asset of kind `video`.
 */
export const designVideos = pgTable(
  'design_videos',
  {
    id: uuid('id').primaryKey(),
    companyId: uuid('company_id').notNull(),
    projectId: uuid('project_id').notNull(),
    renderId: uuid('render_id').notNull(),
    kind: text('kind').$type<VideoKind>().notNull(),
    /** Motion videos only. */
    style: text('style').$type<MotionStyle>(),
    /** Presenter videos only. */
    presenterId: uuid('presenter_id'),
    /** What the avatar says (presenter videos). */
    script: text('script'),
    /** What the video model is asked for (motion videos). */
    prompt: text('prompt'),
    /** Asked-for length of a motion video, or the finished length when the provider reports it. */
    durationSeconds: integer('duration_seconds'),
    provider: text('provider').notNull(),
    model: text('model').notNull(),
    /** Set as soon as the provider accepts the request, so a retry resumes instead of paying twice. */
    providerJobId: text('provider_job_id'),
    outputMediaId: uuid('output_media_id'),
    jobId: uuid('job_id').notNull(),
    completedAt: timestamptz('completed_at'),
    /** Nechtr staff took the video down after a report; `output_media_id` is null from then on. */
    removedAt: timestamptz('removed_at'),
    ...businessColumns(),
  },
  (t) => [
    foreignKey({
      name: 'design_videos_project_fk',
      columns: [t.companyId, t.projectId],
      foreignColumns: [projects.companyId, projects.id],
    }),
    foreignKey({
      name: 'design_videos_render_fk',
      columns: [t.companyId, t.renderId],
      foreignColumns: [renders.companyId, renders.id],
    }),
    foreignKey({
      name: 'design_videos_presenter_fk',
      columns: [t.companyId, t.presenterId],
      foreignColumns: [videoPresenters.companyId, videoPresenters.id],
    }),
    foreignKey({
      name: 'design_videos_output_media_fk',
      columns: [t.companyId, t.outputMediaId],
      foreignColumns: [mediaAssets.companyId, mediaAssets.id],
    }),
    // Target of the composite foreign key from content reports.
    unique('design_videos_company_id_key').on(t.companyId, t.id),
    unique('design_videos_job_key').on(t.jobId),
    index('design_videos_project_idx').on(t.projectId, t.createdAt.desc()),
    check('design_videos_kind_check', sql`${t.kind} IN ('motion', 'presenter')`),
    check(
      'design_videos_shape_check',
      sql`(${t.kind} = 'motion' AND ${t.style} IN ('lights_on', 'night_drift') AND ${t.presenterId} IS NULL)
        OR (${t.kind} = 'presenter' AND ${t.style} IS NULL AND ${t.presenterId} IS NOT NULL AND ${t.script} IS NOT NULL)`,
    ),
  ],
);
