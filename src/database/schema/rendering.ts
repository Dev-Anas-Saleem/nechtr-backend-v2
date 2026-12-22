import { sql } from 'drizzle-orm';
import { foreignKey, index, jsonb, pgTable, text, unique, uuid } from 'drizzle-orm/pg-core';

import type { BeamType, FixtureType, RenderHints } from './catalog.js';
import { businessColumns, timestamptz } from './columns.js';
import { mediaAssets } from './media.js';
import { scenes } from './projects.js';

/** One fixture as it was placed when the render was requested. */
export interface RenderFixtureSnapshot {
  placementId: string;
  fixtureId: string;
  brandName: string;
  model: string;
  name: string;
  fixtureType: FixtureType;
  beamType: BeamType | null;
  beamAngleDeg: number | null;
  colorTempK: number | null;
  lumens: number | null;
  renderHints: RenderHints;
  x: number;
  y: number;
  aimDeg: number | null;
  intensity: number | null;
  label: string | null;
}

/**
 * A night render of a scene. The design and prompt are frozen when it is requested, so the result
 * can always be explained and reproduced even after the design changes. Its progress lives in the
 * job (`job_id`); the finished image is a media asset of kind `render`.
 */
export const renders = pgTable(
  'renders',
  {
    id: uuid('id').primaryKey(),
    companyId: uuid('company_id').notNull(),
    projectId: uuid('project_id').notNull(),
    sceneId: uuid('scene_id').notNull(),
    sourceMediaId: uuid('source_media_id').notNull(),
    outputMediaId: uuid('output_media_id'),
    jobId: uuid('job_id').notNull(),
    design: jsonb('design').$type<RenderFixtureSnapshot[]>().notNull(),
    prompt: text('prompt').notNull(),
    provider: text('provider').notNull(),
    model: text('model').notNull(),
    /** Set as soon as the provider accepts the request, so a retry resumes instead of paying twice. */
    providerPredictionId: text('provider_prediction_id'),
    completedAt: timestamptz('completed_at'),
    /** Nechtr staff took the image down after a report; `output_media_id` is null from then on. */
    removedAt: timestamptz('removed_at'),
    ...businessColumns(),
  },
  (t) => [
    foreignKey({
      name: 'renders_scene_fk',
      columns: [t.companyId, t.sceneId],
      foreignColumns: [scenes.companyId, scenes.id],
    }),
    foreignKey({
      name: 'renders_source_media_fk',
      columns: [t.companyId, t.sourceMediaId],
      foreignColumns: [mediaAssets.companyId, mediaAssets.id],
    }),
    foreignKey({
      name: 'renders_output_media_fk',
      columns: [t.companyId, t.outputMediaId],
      foreignColumns: [mediaAssets.companyId, mediaAssets.id],
    }),
    // Target of the composite foreign key from design videos.
    unique('renders_company_id_key').on(t.companyId, t.id),
    unique('renders_job_key').on(t.jobId),
    index('renders_project_idx').on(t.projectId, t.createdAt.desc()),
    index('renders_scene_idx')
      .on(t.sceneId)
      .where(sql`${t.outputMediaId} IS NOT NULL`),
  ],
);
