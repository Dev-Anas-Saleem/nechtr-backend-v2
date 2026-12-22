import { Inject, Injectable } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';

import { AppError } from '../../common/errors/app-error.js';
import { newId } from '../../common/ids.js';
import { APP_ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.js';
import {
  companycamPhotos,
  companycamProjectLinks,
  type CompanyCamSkipReason,
} from '../../database/schema/index.js';
import { AuditService } from '../audit/audit.service.js';
import {
  JobHandlerFor,
  PermanentJobError,
  type JobContext,
  type JobHandler,
} from '../jobs/job-handler.js';
import type { PhotoContentType } from '../media/media.dto.js';
import { MediaService } from '../media/media.service.js';
import { ProjectsService } from '../projects/projects.service.js';
import {
  CompanyCamApi,
  CompanyCamError,
  type CompanyCamPhoto,
  type Page,
} from './api/companycam-api.js';
import { photoTypeOf } from './api/photo-type.js';
import { CompanyCamConnectionsService } from './companycam-connections.service.js';
import type { CompanyCamSyncPayload, LinkRow } from './companycam-links.service.js';

type Ctx = JobContext<CompanyCamSyncPayload>;

type Fetched =
  | { body: Uint8Array; contentType: PhotoContentType }
  | { skip: CompanyCamSkipReason }
  /** Could not be downloaded this time; not recorded, so the next sync tries again. */
  | { failed: string };

type Outcome = 'imported' | 'skipped' | 'failed' | 'known' | 'link_gone';

/** This many downloads failing in a row means the file host is down, not that photos are bad. */
const MAX_FAILURES_IN_A_ROW = 5;

/**
 * Brings one CompanyCam project's photos into its Nechtr project as site photos. Goes through the
 * whole list, newest first, and takes what the project doesn't have yet: each photo is stored and
 * recorded by itself, so photos show up while it runs and a retry carries on where it stopped.
 * Photos later deleted or edited in CompanyCam are left alone, because a design may use them.
 */
@Injectable()
@JobHandlerFor('companycam.sync')
export class CompanyCamSyncHandler implements JobHandler<CompanyCamSyncPayload> {
  constructor(
    private readonly connections: CompanyCamConnectionsService,
    private readonly api: CompanyCamApi,
    private readonly media: MediaService,
    private readonly projects: ProjectsService,
    private readonly audit: AuditService,
    @Inject(APP_ENV) private readonly env: Env,
  ) {}

  async handle(ctx: Ctx): Promise<Record<string, unknown>> {
    const [link] = await ctx.tenant((tx) =>
      tx
        .select()
        .from(companycamProjectLinks)
        .where(eq(companycamProjectLinks.id, ctx.job.payload.linkId)),
    );

    if (!link) {
      return { done: false, reason: 'no longer linked' };
    }

    try {
      await ctx.tenant((tx) => this.projects.requireInTx(tx, link.projectId));

      return await this.sync(ctx, link);
    } catch (error) {
      // An AppError is a state no retry changes: not connected, sign-in lost, project deleted.
      const permanent =
        error instanceof AppError || (error instanceof CompanyCamError && !error.retryable);

      if (permanent || ctx.job.attempt >= ctx.job.maxAttempts) {
        await this.recordError(ctx, link, describe(error));
      }

      if (permanent) {
        throw new PermanentJobError(error.code, error.message);
      }

      throw error;
    }
  }

  private async sync(ctx: Ctx, link: LinkRow): Promise<Record<string, unknown>> {
    const rows = await ctx.tenant((tx) =>
      tx
        .select({ id: companycamPhotos.externalPhotoId, mediaId: companycamPhotos.mediaId })
        .from(companycamPhotos)
        .where(eq(companycamPhotos.projectId, link.projectId)),
    );
    const known = new Set(rows.map((row) => row.id));
    const max = this.env.COMPANYCAM_MAX_PHOTOS_PER_PROJECT;
    let total = rows.filter((row) => row.mediaId).length;
    const counts = { imported: 0, skipped: 0, failed: 0 };
    let failuresInARow = 0;
    let limitReached = false;

    try {
      for await (const photo of this.photosOf(link, ctx.signal)) {
        if (!photo.usable || known.has(photo.id)) {
          continue;
        }

        if (total >= max) {
          limitReached = true;
          break;
        }

        const outcome = await this.bringIn(ctx, link, photo);

        if (outcome === 'link_gone') {
          return { done: false, reason: 'link changed while syncing', ...counts };
        }

        if (outcome === 'known') {
          continue;
        }

        counts[outcome] += 1;
        total += outcome === 'imported' ? 1 : 0;
        failuresInARow = outcome === 'failed' ? failuresInARow + 1 : 0;

        if (failuresInARow >= MAX_FAILURES_IN_A_ROW) {
          break;
        }
      }
    } finally {
      // Also when the listing fails half way: those photos are in the project.
      if (counts.imported > 0) {
        await ctx.tenant((tx) =>
          this.audit.record(tx, {
            action: 'companycam.photos_imported',
            targetType: 'project',
            targetId: link.projectId,
            projectId: link.projectId,
            metadata: { ...counts, companyCamProjectId: link.externalProjectId },
          }),
        );
      }
    }

    if (counts.failed > 0) {
      throw new CompanyCamError(
        'unavailable',
        `${counts.failed} photo(s) could not be downloaded from CompanyCam`,
      );
    }

    await ctx.tenant((tx) =>
      tx
        .update(companycamProjectLinks)
        .set({ lastSyncedAt: new Date(), lastError: null })
        .where(this.sameLink(link)),
    );

    return { ...counts, limitReached };
  }

  private async *photosOf(link: LinkRow, signal: AbortSignal): AsyncGenerator<CompanyCamPhoto> {
    let cursor: string | null = null;

    do {
      const after: string | null = cursor;
      const page: Page<CompanyCamPhoto> = await this.connections.call((token) =>
        this.api.listPhotos(token, link.externalProjectId, after, signal),
      );

      yield* page.items;
      cursor = page.nextCursor;
    } while (cursor);
  }

  private async bringIn(ctx: Ctx, link: LinkRow, photo: CompanyCamPhoto): Promise<Outcome> {
    const file = await this.fetchPhoto(ctx, photo);

    if ('failed' in file) {
      ctx.logger.warn({ photoId: photo.id, reason: file.failed }, 'CompanyCam photo not read');

      return 'failed';
    }

    const mediaId = 'skip' in file ? null : newId();
    const stored =
      'skip' in file
        ? null
        : {
            ...file,
            key: await this.media.uploadGenerated(
              link.projectId,
              mediaId!,
              file.body,
              file.contentType,
            ),
          };

    return ctx.tenant(async (tx) => {
      // The lock lets only one sync of this link record at a time, and shows if it was changed.
      const [current] = await tx
        .select({ id: companycamProjectLinks.id })
        .from(companycamProjectLinks)
        .where(this.sameLink(link))
        .for('update');

      if (!current) {
        return 'link_gone';
      }

      const [existing] = await tx
        .select({ id: companycamPhotos.id })
        .from(companycamPhotos)
        .where(
          and(
            eq(companycamPhotos.projectId, link.projectId),
            eq(companycamPhotos.externalPhotoId, photo.id),
          ),
        );

      if (existing) {
        return 'known';
      }

      if (stored) {
        await this.media.insertGeneratedInTx(tx, {
          id: mediaId!,
          projectId: link.projectId,
          kind: 'site_photo',
          storageKey: stored.key,
          contentType: stored.contentType,
          byteSize: stored.body.byteLength,
          filename: `companycam-${photo.id}`,
        });
      }

      await tx.insert(companycamPhotos).values({
        id: newId(),
        companyId: link.companyId,
        projectId: link.projectId,
        externalPhotoId: photo.id,
        mediaId,
        skipReason: 'skip' in file ? file.skip : null,
        takenBy: photo.takenBy,
        capturedAt: photo.capturedAt,
      });

      return stored ? 'imported' : 'skipped';
    });
  }

  /** The best version Nechtr can use: the original, else the smaller web one. */
  private async fetchPhoto(ctx: Ctx, photo: CompanyCamPhoto): Promise<Fetched> {
    let skip: CompanyCamSkipReason = 'unsupported_type';
    let failed: string | null = photo.urls.length === 0 ? 'no download address' : null;

    for (const url of photo.urls) {
      try {
        const body = await this.api.download(url, this.env.MEDIA_MAX_UPLOAD_BYTES, ctx.signal);
        const contentType = photoTypeOf(body);

        if (contentType) {
          return { body, contentType };
        }
      } catch (error) {
        ctx.signal.throwIfAborted();

        if (!(error instanceof CompanyCamError)) {
          throw error;
        }

        if (error.code === 'too_large') {
          skip = 'too_large';
        } else {
          failed = error.message;
        }
      }
    }

    return failed ? { failed } : { skip };
  }

  private async recordError(ctx: Ctx, link: LinkRow, message: string): Promise<void> {
    await ctx.tenant((tx) =>
      tx
        .update(companycamProjectLinks)
        .set({ lastError: message })
        .where(eq(companycamProjectLinks.id, link.id)),
    );
  }

  private sameLink(link: LinkRow) {
    return and(
      eq(companycamProjectLinks.id, link.id),
      eq(companycamProjectLinks.externalProjectId, link.externalProjectId),
    );
  }
}

/** What the contractor reads next to the link. */
function describe(error: unknown): string {
  if (error instanceof AppError) {
    return error.message;
  }

  if (error instanceof CompanyCamError && error.code === 'not_found') {
    return 'This project is no longer in the CompanyCam account';
  }

  return 'CompanyCam could not be read. Nechtr will try again at the next check.';
}
