import {
  DeleteObjectCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  NoSuchKey,
  NotFound,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';

import { AppError } from '../../common/errors/app-error.js';
import { APP_ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.js';
import { ObjectStorage, type PresignedRequest, type StoredObject } from './object-storage.js';

/** S3 (or an S3-compatible store in development). Credentials come from the default AWS chain. */
@Injectable()
export class S3ObjectStorage extends ObjectStorage {
  private readonly client: S3Client;

  /** Signs the URLs handed to clients. Same as `client` unless S3_PUBLIC_ENDPOINT is set. */
  private readonly presignClient: S3Client;

  constructor(@Inject(APP_ENV) private readonly env: Env) {
    super();
    this.client = this.createClient(env.S3_ENDPOINT);
    this.presignClient = env.S3_PUBLIC_ENDPOINT
      ? this.createClient(env.S3_PUBLIC_ENDPOINT)
      : this.client;
  }

  async presignUpload(key: string, contentType: string): Promise<PresignedRequest> {
    const ttl = this.env.MEDIA_UPLOAD_URL_TTL_SECONDS;
    const url = await getSignedUrl(
      this.presignClient,
      new PutObjectCommand({ Bucket: this.bucket(), Key: key, ContentType: contentType }),
      { expiresIn: ttl, signableHeaders: new Set(['content-type']) },
    );

    return {
      method: 'PUT',
      url,
      headers: { 'Content-Type': contentType },
      expiresAt: new Date(Date.now() + ttl * 1000),
    };
  }

  async presignDownload(key: string): Promise<PresignedRequest> {
    const ttl = this.env.MEDIA_DOWNLOAD_URL_TTL_SECONDS;
    const url = await getSignedUrl(
      this.presignClient,
      new GetObjectCommand({ Bucket: this.bucket(), Key: key }),
      { expiresIn: ttl },
    );

    return { method: 'GET', url, headers: {}, expiresAt: new Date(Date.now() + ttl * 1000) };
  }

  async head(key: string): Promise<StoredObject | null> {
    try {
      const res = await this.client.send(
        new HeadObjectCommand({ Bucket: this.bucket(), Key: key }),
      );

      return { byteSize: res.ContentLength ?? 0, contentType: res.ContentType ?? null };
    } catch (error) {
      if (error instanceof NotFound) {
        return null;
      }

      throw error;
    }
  }

  async get(key: string): Promise<{ body: Uint8Array; contentType: string } | null> {
    try {
      const res = await this.client.send(new GetObjectCommand({ Bucket: this.bucket(), Key: key }));

      return {
        body: await res.Body!.transformToByteArray(),
        contentType: res.ContentType ?? 'application/octet-stream',
      };
    } catch (error) {
      if (error instanceof NoSuchKey) {
        return null;
      }

      throw error;
    }
  }

  async put(key: string, body: Uint8Array, contentType: string): Promise<void> {
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket(),
        Key: key,
        Body: body,
        ContentType: contentType,
      }),
    );
  }

  async delete(key: string): Promise<void> {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket(), Key: key }));
  }

  async deletePrefix(prefix: string): Promise<number> {
    let deleted = 0;

    // Always the first page: what it listed is gone before the next call.
    for (;;) {
      const page = await this.client.send(
        new ListObjectsV2Command({ Bucket: this.bucket(), Prefix: prefix }),
      );
      const keys = (page.Contents ?? []).flatMap((object) => (object.Key ? [object.Key] : []));

      if (keys.length === 0) {
        return deleted;
      }

      const res = await this.client.send(
        new DeleteObjectsCommand({
          Bucket: this.bucket(),
          Delete: { Objects: keys.map((Key) => ({ Key })), Quiet: true },
        }),
      );

      if (res.Errors?.length) {
        throw new Error(`Could not delete ${res.Errors.length} files: ${res.Errors[0]!.Message}`);
      }

      deleted += keys.length;
    }
  }

  private createClient(endpoint: string | undefined): S3Client {
    return new S3Client({
      region: this.env.AWS_REGION,
      endpoint,
      forcePathStyle: this.env.S3_FORCE_PATH_STYLE,
    });
  }

  private bucket(): string {
    if (!this.env.S3_BUCKET) {
      throw new AppError(
        HttpStatus.SERVICE_UNAVAILABLE,
        'storage_not_configured',
        'File storage is not configured on this server (S3_BUCKET)',
      );
    }

    return this.env.S3_BUCKET;
  }
}
