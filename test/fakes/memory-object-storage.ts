import {
  ObjectStorage,
  type PresignedRequest,
  type StoredObject,
} from '../../src/modules/media/object-storage.js';

/** In-memory stand-in for S3. Tests "upload" with `simulateUpload` instead of a real PUT. */
export class MemoryObjectStorage extends ObjectStorage {
  readonly objects = new Map<string, StoredObject & { body?: Uint8Array }>();

  simulateUpload(key: string, byteSize: number, contentType: string): void {
    this.objects.set(key, { byteSize, contentType });
  }

  presignUpload(key: string, contentType: string): Promise<PresignedRequest> {
    return Promise.resolve({
      method: 'PUT',
      url: `https://storage.test/${key}?signature=put`,
      headers: { 'Content-Type': contentType },
      expiresAt: new Date(Date.now() + 900_000),
    });
  }

  presignDownload(key: string): Promise<PresignedRequest> {
    return Promise.resolve({
      method: 'GET',
      url: `https://storage.test/${key}?signature=get`,
      headers: {},
      expiresAt: new Date(Date.now() + 3_600_000),
    });
  }

  head(key: string): Promise<StoredObject | null> {
    const object = this.objects.get(key);

    return Promise.resolve(
      object ? { byteSize: object.byteSize, contentType: object.contentType } : null,
    );
  }

  get(key: string): Promise<{ body: Uint8Array; contentType: string } | null> {
    const object = this.objects.get(key);

    return Promise.resolve(
      object
        ? {
            body: object.body ?? new Uint8Array(object.byteSize),
            contentType: object.contentType ?? 'application/octet-stream',
          }
        : null,
    );
  }

  put(key: string, body: Uint8Array, contentType: string): Promise<void> {
    this.objects.set(key, { byteSize: body.byteLength, contentType, body });

    return Promise.resolve();
  }

  delete(key: string): Promise<void> {
    this.objects.delete(key);

    return Promise.resolve();
  }

  deletePrefix(prefix: string): Promise<number> {
    const keys = [...this.objects.keys()].filter((key) => key.startsWith(prefix));

    keys.forEach((key) => this.objects.delete(key));

    return Promise.resolve(keys.length);
  }
}
