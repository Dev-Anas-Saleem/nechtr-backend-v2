import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, isNull } from 'drizzle-orm';

import { AppError } from '../../common/errors/app-error.js';
import { newId } from '../../common/ids.js';
import { RequestContext } from '../../common/request-context.js';
import { APP_ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.js';
import { DatabaseService, type Tx } from '../../database/database.service.js';
import { mediaAssets } from '../../database/schema/index.js';
import { AuditService } from '../audit/audit.service.js';
import { ProjectsService } from '../projects/projects.service.js';
import type { SceneDto } from '../projects/scenes.dto.js';
import { ScenesService, toSceneDto } from '../projects/scenes.service.js';
import {
  PHOTO_CONTENT_TYPES,
  type CreateUploadDto,
  type MediaDto,
  type SetScenePhotoDto,
  type UploadDto,
} from './media.dto.js';
import { ObjectStorage } from './object-storage.js';

export type MediaRow = typeof mediaAssets.$inferSelect;

/**
 * Site photos and other project files. Uploads go straight from the app to S3 with a presigned
 * URL: the app asks for an upload, PUTs the bytes, then calls `complete`, which checks what
 * actually arrived before the file can be used.
 */
@Injectable()
export class MediaService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly context: RequestContext,
    private readonly storage: ObjectStorage,
    private readonly projects: ProjectsService,
    private readonly scenes: ScenesService,
    @Inject(APP_ENV) private readonly env: Env,
  ) {}

  async createUpload(projectId: string, input: CreateUploadDto): Promise<UploadDto> {
    const row = await this.db.tenant((tx) => this.createUploadInTx(tx, projectId, input));

    return this.uploadOf(row);
  }

  /**
   * For other modules (install photos): records a pending upload of a project in the caller's
   * transaction. Sending the same id again returns the same upload while it is still open.
   */
  async createUploadInTx(
    tx: Tx,
    projectId: string,
    input: CreateUploadDto,
    kind: Extract<MediaRow['kind'], 'site_photo' | 'install_photo'> = 'site_photo',
  ): Promise<MediaRow> {
    const { companyId } = this.context.requireTenant();
    const actor = this.context.requireActor();

    if (input.byteSize > this.env.MEDIA_MAX_UPLOAD_BYTES) {
      throw tooLarge(this.env.MEDIA_MAX_UPLOAD_BYTES);
    }

    const id = input.id ?? newId();

    await this.projects.requireInTx(tx, projectId);

    const [created] = await tx
      .insert(mediaAssets)
      .values({
        id,
        companyId,
        projectId,
        kind,
        storageKey: storageKey(companyId, projectId, id, PHOTO_CONTENT_TYPES[input.contentType]),
        contentType: input.contentType,
        byteSize: input.byteSize,
        width: input.width ?? null,
        height: input.height ?? null,
        filename: input.filename ?? null,
        createdBy: actor.userId,
        updatedBy: actor.userId,
      })
      .onConflictDoNothing({ target: mediaAssets.id })
      .returning();
    const row = created ?? (await this.requireReplay(tx, projectId, id));

    if (row.status !== 'pending') {
      throw AppError.conflict('upload_closed', 'This upload is already complete or was rejected');
    }

    return row;
  }

  /** The media and where to PUT its bytes. */
  async uploadOf(row: MediaRow): Promise<UploadDto> {
    return {
      media: await this.toDto(row),
      upload: await this.storage.presignUpload(row.storageKey, row.contentType),
    };
  }

  /**
   * Called by the app after its PUT succeeds. Checks the object in storage and marks the media
   * ready. A file that is missing stays pending (retry the PUT); one that is too big or of the
   * wrong type is deleted and the media marked failed.
   */
  async complete(projectId: string, mediaId: string): Promise<MediaDto> {
    const pending = await this.db.tenant((tx) => this.requireInTx(tx, projectId, mediaId));

    if (pending.status === 'ready') {
      return this.toDto(pending);
    }

    if (pending.status === 'failed') {
      throw AppError.conflict('upload_closed', 'This upload was rejected. Start a new one.');
    }

    const stored = await this.storage.head(pending.storageKey);

    if (!stored) {
      throw AppError.conflict('upload_missing', 'No file has arrived yet. PUT it, then retry.');
    }

    const problem =
      stored.byteSize > this.env.MEDIA_MAX_UPLOAD_BYTES
        ? `The file is larger than ${this.env.MEDIA_MAX_UPLOAD_BYTES} bytes`
        : stored.contentType !== pending.contentType
          ? `The file was sent as ${stored.contentType ?? 'unknown'}, not ${pending.contentType}`
          : null;

    if (problem) {
      await this.storage.delete(pending.storageKey);
      await this.finishUpload(pending, { status: 'failed' }, { reason: problem });

      throw new AppError(HttpStatus.UNPROCESSABLE_ENTITY, 'upload_rejected', problem);
    }

    const ready = await this.finishUpload(pending, {
      status: 'ready',
      byteSize: stored.byteSize,
      uploadedAt: new Date(),
    });

    return this.toDto(ready);
  }

  /** Ready files of a project, newest first, with download URLs. */
  async list(projectId: string): Promise<MediaDto[]> {
    const rows = await this.db.tenant(async (tx) => {
      await this.projects.requireInTx(tx, projectId);

      return tx
        .select()
        .from(mediaAssets)
        .where(
          and(
            eq(mediaAssets.projectId, projectId),
            eq(mediaAssets.status, 'ready'),
            isNull(mediaAssets.deletedAt),
          ),
        )
        .orderBy(desc(mediaAssets.createdAt), desc(mediaAssets.id));
    });

    return Promise.all(rows.map((row) => this.toDto(row)));
  }

  async get(projectId: string, mediaId: string): Promise<MediaDto> {
    return this.toDto(await this.db.tenant((tx) => this.requireInTx(tx, projectId, mediaId)));
  }

  /** Chooses the site photo of a scene: a ready photo of the same project, or null to clear it. */
  async setScenePhoto(
    projectId: string,
    sceneId: string,
    input: SetScenePhotoDto,
  ): Promise<SceneDto> {
    const scene = await this.db.tenant(async (tx) => {
      if (input.mediaId) {
        const media = await this.requireInTx(tx, projectId, input.mediaId);

        if (media.kind !== 'site_photo' || media.status !== 'ready') {
          throw AppError.conflict(
            'media_not_usable',
            'Choose a site photo whose upload is complete',
          );
        }
      }

      return this.scenes.setPhotoInTx(tx, projectId, sceneId, input.mediaId, input.version);
    });

    return toSceneDto(scene);
  }

  /**
   * For the worker: stores a file it made or fetched (a render, a video, an imported photo) in object storage. Call `insertGeneratedInTx`
   * afterwards to record it; an object without a row is harmless and cleaned up by lifecycle rules.
   */
  async uploadGenerated(
    projectId: string,
    mediaId: string,
    body: Uint8Array,
    contentType: string,
  ): Promise<string> {
    const { companyId } = this.context.requireTenant();
    const key = storageKey(companyId, projectId, mediaId, extensionFor(contentType));

    await this.storage.put(key, body, contentType);

    return key;
  }

  async insertGeneratedInTx(
    tx: Tx,
    values: {
      id: string;
      projectId: string;
      kind: MediaRow['kind'];
      storageKey: string;
      contentType: string;
      byteSize: number;
      filename?: string;
    },
  ): Promise<MediaRow> {
    const { companyId } = this.context.requireTenant();
    const [row] = await tx
      .insert(mediaAssets)
      .values({ ...values, companyId, status: 'ready', uploadedAt: new Date() })
      .onConflictDoNothing({ target: mediaAssets.id })
      .returning();

    return row ?? this.requireInTx(tx, values.projectId, values.id);
  }

  /** The bytes of a stored file, for the worker. */
  async read(row: MediaRow): Promise<{ body: Uint8Array; contentType: string }> {
    const object = await this.storage.get(row.storageKey);

    if (!object) {
      throw AppError.notFound('media');
    }

    return object;
  }

  /** A download URL for the worker to hand to a provider. */
  async downloadUrl(row: MediaRow): Promise<string> {
    return (await this.storage.presignDownload(row.storageKey)).url;
  }

  /**
   * For other modules: a live file of a live project in the current company. Throws 404
   * `project_not_found` or `media_not_found`.
   */
  async requireInTx(tx: Tx, projectId: string, mediaId: string): Promise<MediaRow> {
    await this.projects.requireInTx(tx, projectId);

    const [row] = await tx
      .select()
      .from(mediaAssets)
      .where(
        and(
          eq(mediaAssets.id, mediaId),
          eq(mediaAssets.projectId, projectId),
          isNull(mediaAssets.deletedAt),
        ),
      );

    if (!row) {
      throw AppError.notFound('media');
    }

    return row;
  }

  /**
   * For taking down reported AI content: hides the file and deletes its bytes, so addresses
   * already handed out stop working too. Works for a deleted project. If storage fails, the
   * caller's transaction rolls back and the whole thing can be tried again.
   */
  async takeDownInTx(tx: Tx, mediaId: string): Promise<void> {
    const [row] = await tx
      .update(mediaAssets)
      .set({ deletedAt: new Date(), updatedAt: new Date() })
      .where(eq(mediaAssets.id, mediaId))
      .returning();

    if (row) {
      await this.storage.delete(row.storageKey);
    }
  }

  async toDto(row: MediaRow): Promise<MediaDto> {
    const download =
      row.status === 'ready' ? await this.storage.presignDownload(row.storageKey) : null;

    return {
      id: row.id,
      projectId: row.projectId,
      kind: row.kind,
      status: row.status,
      contentType: row.contentType,
      byteSize: row.byteSize,
      width: row.width,
      height: row.height,
      filename: row.filename,
      url: download?.url ?? null,
      urlExpiresAt: download?.expiresAt ?? null,
      createdAt: row.createdAt,
      uploadedAt: row.uploadedAt,
    };
  }

  /** Moves a pending upload to its final state, once: a parallel `complete` changes nothing. */
  private async finishUpload(
    pending: MediaRow,
    values: Partial<Pick<MediaRow, 'status' | 'byteSize' | 'uploadedAt'>>,
    metadata?: Record<string, unknown>,
  ): Promise<MediaRow> {
    const actor = this.context.requireActor();

    return this.db.tenant(async (tx) => {
      const [after] = await tx
        .update(mediaAssets)
        .set({ ...values, updatedAt: new Date(), updatedBy: actor.userId })
        .where(and(eq(mediaAssets.id, pending.id), eq(mediaAssets.status, 'pending')))
        .returning();

      if (!after) {
        return this.requireInTx(tx, pending.projectId, pending.id);
      }

      await this.audit.record(tx, {
        action: after.status === 'ready' ? 'media.uploaded' : 'media.rejected',
        targetType: 'media',
        targetId: after.id,
        projectId: after.projectId,
        after: { kind: after.kind, contentType: after.contentType, byteSize: after.byteSize },
        metadata,
      });

      return after;
    });
  }

  private async requireReplay(tx: Tx, projectId: string, id: string): Promise<MediaRow> {
    const [existing] = await tx
      .select()
      .from(mediaAssets)
      .where(and(eq(mediaAssets.id, id), eq(mediaAssets.projectId, projectId)));

    if (!existing) {
      throw AppError.conflict('id_conflict', 'This id is already used. Generate a new one.');
    }

    return existing;
  }
}

export function storageKey(
  companyId: string,
  projectId: string,
  mediaId: string,
  extension: string,
): string {
  return `companies/${companyId}/projects/${projectId}/media/${mediaId}.${extension}`;
}

const GENERATED_EXTENSIONS: Record<string, string> = {
  ...PHOTO_CONTENT_TYPES,
  'video/mp4': 'mp4',
  'video/webm': 'webm',
};

function extensionFor(contentType: string): string {
  return GENERATED_EXTENSIONS[contentType] ?? 'bin';
}

function tooLarge(max: number): AppError {
  return new AppError(
    HttpStatus.PAYLOAD_TOO_LARGE,
    'file_too_large',
    `Files can be at most ${max} bytes`,
    { maxBytes: max },
  );
}
