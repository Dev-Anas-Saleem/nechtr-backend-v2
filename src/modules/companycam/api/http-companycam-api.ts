import type { Env } from '../../../config/env.js';
import {
  CompanyCamApi,
  CompanyCamError,
  type CompanyCamCompany,
  type CompanyCamPhoto,
  type CompanyCamProject,
  type CompanyCamTokens,
  type Page,
} from './companycam-api.js';

/** Only what the photo sync needs. They must also be ticked on the application in CompanyCam. */
const SCOPES = [
  'companies:read',
  'projects:read',
  'photos:read',
  'webhooks:write',
  'webhooks:destroy',
];

/** New photos, and photos moved to another project. */
const WEBHOOK_SCOPES = ['photo.created', 'photo.updated'];

const API_TIMEOUT_MS = 15_000;
const DOWNLOAD_TIMEOUT_MS = 60_000;

interface Envelope<T> {
  data: T;
  meta?: { next_cursor?: string | null; has_next?: boolean };
}

interface RawAddress {
  street_address_1?: string | null;
  street_address_2?: string | null;
  city?: string | null;
  state?: string | null;
  postal_code?: string | null;
}

export interface RawProject {
  id: string | number;
  name?: string | null;
  address?: RawAddress | null;
  photo_count?: number | null;
  project_url?: string | null;
  archived?: boolean;
}

export interface RawPhoto {
  id: string | number;
  status?: string;
  processing_status?: string;
  uris?: { type: string; uri?: string; url?: string }[];
  creator_name?: string | null;
  captured_at?: string | number | null;
}

/**
 * CompanyCam's public API v1 (https://developers.companycam.com/api-reference), not the older v2
 * at api.companycam.com, which stops working on 1 September 2027. Responses are wrapped in
 * `{data, errors, meta}`.
 */
export class HttpCompanyCamApi extends CompanyCamApi {
  constructor(private readonly env: Env) {
    super();
  }

  get configured(): boolean {
    return Boolean(this.env.COMPANYCAM_CLIENT_ID && this.env.COMPANYCAM_CLIENT_SECRET);
  }

  authorizeUrl(redirectUri: string, state: string): string {
    const url = new URL('/oauth/authorize', this.env.COMPANYCAM_URL);

    url.search = new URLSearchParams({
      client_id: this.env.COMPANYCAM_CLIENT_ID ?? '',
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: SCOPES.join(' '),
      state,
    }).toString();

    return url.toString();
  }

  exchangeCode(code: string, redirectUri: string): Promise<CompanyCamTokens> {
    return this.token({ grant_type: 'authorization_code', code, redirect_uri: redirectUri });
  }

  refresh(refreshToken: string): Promise<CompanyCamTokens> {
    return this.token({ grant_type: 'refresh_token', refresh_token: refreshToken });
  }

  async currentCompany(token: string): Promise<CompanyCamCompany> {
    const { data } = await this.api<{ id: string | number; name?: string | null }>(
      token,
      '/companies/current',
    );

    return { id: String(data.id), name: data.name || 'CompanyCam' };
  }

  async searchProjects(
    token: string,
    query: { text?: string; cursor?: string; limit: number },
  ): Promise<Page<CompanyCamProject>> {
    const params = new URLSearchParams({ limit: String(query.limit) });

    if (query.text) {
      params.set('query', query.text);
    }

    if (query.cursor) {
      params.set('after', query.cursor);
    }

    const page = await this.api<RawProject[]>(token, `/projects/search?${params.toString()}`);

    return { items: page.data.map(toProject), nextCursor: nextCursor(page) };
  }

  async getProject(token: string, projectId: string): Promise<CompanyCamProject> {
    const { data } = await this.api<RawProject>(
      token,
      `/projects/${encodeURIComponent(projectId)}`,
    );

    return toProject(data);
  }

  async listPhotos(
    token: string,
    projectId: string,
    cursor: string | null,
    signal?: AbortSignal,
  ): Promise<Page<CompanyCamPhoto>> {
    const params = new URLSearchParams({ limit: '100' });

    if (cursor) {
      params.set('after', cursor);
    }

    const page = await this.api<RawPhoto[]>(
      token,
      `/projects/${encodeURIComponent(projectId)}/photos?${params.toString()}`,
      { signal },
    );

    return { items: page.data.map(toPhoto), nextCursor: nextCursor(page) };
  }

  /** Photo files are on CompanyCam's public file host, so the token is not sent. */
  async download(url: string, maxBytes: number, signal?: AbortSignal): Promise<Uint8Array> {
    const res = await this.fetch(url, { signal }, DOWNLOAD_TIMEOUT_MS);

    await assertOk(res, 'photo download');

    if (Number(res.headers.get('content-length') ?? 0) > maxBytes) {
      await res.body?.cancel();

      throw tooLarge(maxBytes);
    }

    const chunks: Uint8Array[] = [];
    let size = 0;

    try {
      for await (const chunk of res.body ?? []) {
        size += chunk.byteLength;

        if (size > maxBytes) {
          throw tooLarge(maxBytes);
        }

        chunks.push(chunk);
      }
    } catch (error) {
      throw error instanceof CompanyCamError ? error : unavailable(error);
    }

    return Buffer.concat(chunks);
  }

  async createWebhook(token: string, url: string, secret: string): Promise<string> {
    const { data } = await this.api<{ id: string | number }>(token, '/webhooks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ webhook: { url, scopes: WEBHOOK_SCOPES, token: secret } }),
    });

    return String(data.id);
  }

  async deleteWebhook(token: string, webhookId: string): Promise<void> {
    const path = `/public_api/v1/webhooks/${encodeURIComponent(webhookId)}`;
    const res = await this.fetch(new URL(path, this.env.COMPANYCAM_URL), {
      method: 'DELETE',
      headers: bearer(token),
    });

    await assertOk(res, 'DELETE /webhooks');
  }

  private async token(grant: Record<string, string>): Promise<CompanyCamTokens> {
    const res = await this.fetch(new URL('/oauth/token', this.env.COMPANYCAM_URL), {
      method: 'POST',
      body: new URLSearchParams({
        ...grant,
        client_id: this.env.COMPANYCAM_CLIENT_ID ?? '',
        client_secret: this.env.COMPANYCAM_CLIENT_SECRET ?? '',
      }),
    });

    // OAuth answers 400 invalid_grant for a used or expired code or refresh token.
    if (res.status === 400) {
      const { error } = (await res.json().catch(() => ({}))) as { error?: string };

      throw new CompanyCamError(
        error === 'invalid_grant' ? 'unauthorized' : 'rejected',
        `CompanyCam refused the sign-in: ${error ?? 'bad request'}`,
      );
    }

    // 401 here is about Nechtr's own client id and secret, not the contractor's sign-in.
    if (res.status === 401) {
      throw new CompanyCamError('rejected', "CompanyCam refused Nechtr's client id or secret");
    }

    await assertOk(res, 'sign-in');

    const body = await readJson<{
      access_token: string;
      refresh_token: string;
      expires_in: number;
    }>(res);

    return {
      accessToken: body.access_token,
      refreshToken: body.refresh_token,
      expiresAt: new Date(Date.now() + body.expires_in * 1000),
    };
  }

  private async api<T>(token: string, path: string, init: RequestInit = {}): Promise<Envelope<T>> {
    const res = await this.fetch(new URL(`/public_api/v1${path}`, this.env.COMPANYCAM_URL), {
      ...init,
      headers: { ...(init.headers as Record<string, string>), ...bearer(token) },
    });

    await assertOk(res, `${init.method ?? 'GET'} ${path.split('?')[0]}`);

    return readJson<Envelope<T>>(res);
  }

  private async fetch(
    url: string | URL,
    init: RequestInit,
    timeoutMs = API_TIMEOUT_MS,
  ): Promise<Response> {
    const timeout = AbortSignal.timeout(timeoutMs);
    const signal = init.signal ? AbortSignal.any([init.signal, timeout]) : timeout;

    try {
      return await fetch(url, { ...init, signal });
    } catch (error) {
      throw unavailable(error);
    }
  }
}

export function toProject(raw: RawProject): CompanyCamProject {
  const address = raw.address ?? {};
  const region = [address.state, address.postal_code].filter(Boolean).join(' ');
  const line = [address.street_address_1, address.street_address_2, address.city, region]
    .filter(Boolean)
    .join(', ');

  return {
    id: String(raw.id),
    name: raw.name || line || 'Untitled project',
    address: line || null,
    photoCount: raw.photo_count ?? null,
    url: raw.project_url ?? null,
    archived: raw.archived ?? false,
  };
}

/** The original first, then the web size, which is smaller and always a common image type. */
const VERSIONS = ['original', 'web'];

export function toPhoto(raw: RawPhoto): CompanyCamPhoto {
  const byType = new Map((raw.uris ?? []).map((uri) => [uri.type, uri.url ?? uri.uri]));

  return {
    id: String(raw.id),
    usable:
      raw.status !== 'deleted' &&
      (raw.processing_status === undefined || raw.processing_status === 'processed'),
    urls: VERSIONS.flatMap((type) => byType.get(type) ?? []),
    takenBy: raw.creator_name || null,
    capturedAt: toDate(raw.captured_at),
  };
}

/** ISO 8601 in this API; the older one used Unix seconds, and webhooks may still. */
function toDate(value: string | number | null | undefined): Date | null {
  if (value === null || value === undefined) {
    return null;
  }

  const date = new Date(typeof value === 'number' ? value * 1000 : value);

  return Number.isNaN(date.getTime()) ? null : date;
}

function nextCursor(page: Envelope<unknown>): string | null {
  return page.meta?.has_next ? (page.meta.next_cursor ?? null) : null;
}

function bearer(token: string): Record<string, string> {
  return { Authorization: `Bearer ${token}` };
}

async function readJson<T>(res: Response): Promise<T> {
  try {
    return (await res.json()) as T;
  } catch (error) {
    throw unavailable(error);
  }
}

async function assertOk(res: Response, what: string): Promise<void> {
  if (res.ok) {
    return;
  }

  const detail = (await res.text().catch(() => '')).slice(0, 300);
  const code =
    res.status === 401
      ? 'unauthorized'
      : res.status === 404
        ? 'not_found'
        : res.status === 429
          ? 'rate_limited'
          : res.status >= 500
            ? 'unavailable'
            : 'rejected';

  throw new CompanyCamError(code, `CompanyCam ${what} returned ${res.status}: ${detail}`);
}

function unavailable(error: unknown): CompanyCamError {
  return new CompanyCamError(
    'unavailable',
    `CompanyCam did not answer: ${error instanceof Error ? error.message : String(error)}`,
  );
}

function tooLarge(maxBytes: number): CompanyCamError {
  return new CompanyCamError('too_large', `The photo is larger than ${maxBytes} bytes`);
}
