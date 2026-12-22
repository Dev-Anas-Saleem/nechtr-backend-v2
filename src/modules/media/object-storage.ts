/** What a stored object looks like, from a HEAD request. */
export interface StoredObject {
  byteSize: number;
  contentType: string | null;
}

export interface PresignedRequest {
  method: 'PUT' | 'GET';
  url: string;
  /** Headers the client must send exactly as given, or the signature fails. */
  headers: Record<string, string>;
  expiresAt: Date;
}

/**
 * Object storage behind the media module. Production uses S3 (`S3ObjectStorage`); tests swap in
 * an in-memory fake. Keys are opaque paths such as `companies/<id>/projects/<id>/media/<id>.jpg`.
 */
export abstract class ObjectStorage {
  /** A URL the app PUTs the file to directly, so the bytes never pass through the API. */
  abstract presignUpload(key: string, contentType: string): Promise<PresignedRequest>;

  /** A short-lived URL to download the file. */
  abstract presignDownload(key: string): Promise<PresignedRequest>;

  /** The object's size and type, or null when nothing was uploaded under the key. */
  abstract head(key: string): Promise<StoredObject | null>;

  /** Reads an object's bytes, or null when nothing is stored under the key. */
  abstract get(key: string): Promise<{ body: Uint8Array; contentType: string } | null>;

  /** Writes bytes from the server side (the worker storing a render). */
  abstract put(key: string, body: Uint8Array, contentType: string): Promise<void>;

  abstract delete(key: string): Promise<void>;

  /** Deletes every object whose key starts with `prefix`. Returns how many there were. */
  abstract deletePrefix(prefix: string): Promise<number>;
}
