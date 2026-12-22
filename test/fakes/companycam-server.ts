import { randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

export const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 1, 2, 3, 4, 5, 6, 7, 8]);
export const HEIC = Buffer.from('\0\0\0\x18ftypheic\0\0\0\0', 'latin1');

export interface ServedPhoto {
  id: string;
  /** Files by version. Leave one out and CompanyCam does not offer it. */
  files: { original?: Buffer; web?: Buffer };
  processingStatus?: string;
}

/**
 * A stand-in for CompanyCam over real HTTP, shaped after its OpenAPI file: OAuth with refresh
 * tokens that work once, the {data, errors, meta} envelope, cursors, webhooks and photo files.
 */
export class CompanyCamServer {
  readonly projects = new Map<string, { name: string; photos: ServedPhoto[] }>();

  readonly webhooks = new Map<string, { url: string; token: string; scopes: string[] }>();

  account = { id: '700', name: 'Glow Co on CompanyCam' };

  /** Every request, as "METHOD /path". */
  requests: string[] = [];

  /** Answer photo files with this status instead. */
  failFilesWith: number | null = null;

  tokenLifetimeSeconds = 86_400;

  pageSize = 2;

  private readonly codes = new Set<string>();

  private readonly accessTokens = new Set<string>();

  private readonly refreshTokens = new Set<string>();

  private readonly server: Server = createServer((req, res) => {
    this.handle(req, res).catch((error: unknown) => {
      res.writeHead(500).end(String(error));
    });
  });

  url = '';

  async start(): Promise<void> {
    await new Promise<void>((resolve) => this.server.listen(0, '127.0.0.1', resolve));
    this.url = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  async stop(): Promise<void> {
    this.server.closeAllConnections();
    await new Promise((resolve) => this.server.close(resolve));
  }

  /** What CompanyCam does when the contractor clicks Approve. */
  approve(): string {
    const code = randomUUID();

    this.codes.add(code);

    return code;
  }

  /** The access token stops working, as when it is revoked early. */
  dropAccessTokens(): void {
    this.accessTokens.clear();
  }

  /** The contractor removed Nechtr in CompanyCam: nothing works until they connect again. */
  revokeAll(): void {
    this.accessTokens.clear();
    this.refreshTokens.clear();
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url!, this.url);
    const path = url.pathname;

    this.requests.push(`${req.method} ${path}`);

    let raw = '';

    for await (const chunk of req) {
      raw += String(chunk);
    }

    if (path === '/oauth/token') {
      this.token(new URLSearchParams(raw), res);

      return;
    }

    if (path.startsWith('/files/')) {
      this.file(path, req, res);

      return;
    }

    if (!this.accessTokens.has(req.headers.authorization?.replace('Bearer ', '') ?? '')) {
      send(res, 401, { data: {}, errors: [{ code: 'invalid_token', message: 'no' }], meta: {} });

      return;
    }

    this.api(req.method!, path.replace('/public_api/v1', ''), url.searchParams, raw, res);
  }

  private token(form: URLSearchParams, res: ServerResponse): void {
    if (form.get('client_id') !== 'test-client' || form.get('client_secret') !== 'test-secret') {
      send(res, 401, { error: 'invalid_client' });

      return;
    }

    const valid =
      form.get('grant_type') === 'refresh_token'
        ? this.refreshTokens.delete(form.get('refresh_token') ?? '')
        : this.codes.delete(form.get('code') ?? '') && Boolean(form.get('redirect_uri'));

    if (!valid) {
      send(res, 400, { error: 'invalid_grant' });

      return;
    }

    const access = `access-${randomUUID()}`;
    const refresh = `refresh-${randomUUID()}`;

    this.accessTokens.add(access);
    this.refreshTokens.add(refresh);
    send(res, 200, {
      access_token: access,
      refresh_token: refresh,
      token_type: 'bearer',
      expires_in: this.tokenLifetimeSeconds,
    });
  }

  private file(path: string, req: IncomingMessage, res: ServerResponse): void {
    const [, , id, version] = path.split('/');
    const photo = [...this.projects.values()].flatMap((p) => p.photos).find((p) => p.id === id);
    const body = photo?.files[version as 'original' | 'web'];

    // The file host is public; Nechtr must not hand it the contractor's token.
    if (this.failFilesWith || req.headers.authorization || !body) {
      res.writeHead(this.failFilesWith ?? (req.headers.authorization ? 400 : 404)).end();

      return;
    }

    res.writeHead(200, { 'Content-Type': 'application/octet-stream' }).end(body);
  }

  private api(
    method: string,
    path: string,
    query: URLSearchParams,
    raw: string,
    res: ServerResponse,
  ): void {
    const [, resource, id, child] = path.split('/');

    if (path === '/companies/current') {
      send(res, 200, envelope(this.account));

      return;
    }

    if (resource === 'webhooks') {
      if (method === 'DELETE') {
        res.writeHead(this.webhooks.delete(id!) ? 204 : 404).end();

        return;
      }

      const { webhook } = JSON.parse(raw) as {
        webhook: { url: string; token: string; scopes: string[] };
      };
      const webhookId = String(this.webhooks.size + 1);

      this.webhooks.set(webhookId, webhook);
      send(res, 201, envelope({ id: webhookId, ...webhook, enabled: true }));

      return;
    }

    if (path === '/projects/search') {
      const text = query.get('query')?.toLowerCase() ?? '';
      const found = [...this.projects].filter(([, p]) => p.name.toLowerCase().includes(text));

      send(
        res,
        200,
        envelope(
          found.map(([key]) => this.projectBody(key)),
          { next_cursor: null, has_next: false },
        ),
      );

      return;
    }

    const project = this.projects.get(id ?? '');

    if (!project) {
      send(res, 404, { data: {}, errors: [{ code: 'not_found', message: 'no' }], meta: {} });

      return;
    }

    if (child === 'photos') {
      const from = Number(query.get('after') ?? 0);
      const page = project.photos.slice(from, from + this.pageSize);
      const next = from + this.pageSize;

      send(
        res,
        200,
        envelope(
          page.map((photo) => this.photoBody(id!, photo)),
          { next_cursor: String(next), has_next: next < project.photos.length },
        ),
      );

      return;
    }

    send(res, 200, envelope(this.projectBody(id!)));
  }

  private projectBody(id: string) {
    const project = this.projects.get(id)!;

    return {
      id,
      name: project.name,
      archived: false,
      address: {
        street_address_1: '12 Oak Hill Dr',
        street_address_2: '',
        city: 'Austin',
        state: 'TX',
        postal_code: '78704',
        country: null,
      },
      photo_count: project.photos.length,
      project_url: `https://app.companycam.com/projects/${id}`,
    };
  }

  private photoBody(projectId: string, photo: ServedPhoto) {
    return {
      id: photo.id,
      project_id: projectId,
      status: 'active',
      processing_status: photo.processingStatus ?? 'processed',
      creator_name: 'Sam Crew',
      captured_at: '2026-12-20T16:00:00.000Z',
      uris: Object.keys(photo.files).map((type) => {
        const url = `${this.url}/files/${photo.id}/${type}`;

        return { type, uri: url, url };
      }),
    };
  }
}

function envelope(data: unknown, meta: Record<string, unknown> = {}) {
  return { data, errors: [], meta };
}

function send(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(body));
}
