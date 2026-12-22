import { crc32, deflateSync } from 'node:zlib';

import {
  CompanyCamApi,
  CompanyCamError,
  type CompanyCamCompany,
  type CompanyCamPhoto,
  type CompanyCamProject,
  type CompanyCamTokens,
  type Page,
} from './companycam-api.js';

const PROJECTS: CompanyCamProject[] = [
  project('1001', 'Johnson front yard', '12 Oak Hill Dr, Austin, TX 78704', 3),
  project('1002', 'Rivera backyard and pool', '480 Lakeview Ct, Austin, TX 78746', 2),
];

/**
 * A made-up CompanyCam account with two projects (COMPANYCAM_PROVIDER=fake, development only), so
 * the flow can be tried without an account. Approving is skipped: the "CompanyCam page" is the
 * app's own return address with a code already in it.
 */
export class FakeCompanyCamApi extends CompanyCamApi {
  readonly configured = true;

  authorizeUrl(redirectUri: string, state: string): string {
    const url = new URL(redirectUri);

    url.searchParams.set('code', 'fake-code');
    url.searchParams.set('state', state);

    return url.toString();
  }

  exchangeCode(): Promise<CompanyCamTokens> {
    return Promise.resolve(tokens());
  }

  refresh(): Promise<CompanyCamTokens> {
    return Promise.resolve(tokens());
  }

  currentCompany(): Promise<CompanyCamCompany> {
    return Promise.resolve({ id: '1', name: 'Demo CompanyCam account' });
  }

  searchProjects(_token: string, query: { text?: string }): Promise<Page<CompanyCamProject>> {
    const text = query.text?.toLowerCase() ?? '';
    const items = PROJECTS.filter((p) => `${p.name} ${p.address}`.toLowerCase().includes(text));

    return Promise.resolve({ items, nextCursor: null });
  }

  getProject(_token: string, projectId: string): Promise<CompanyCamProject> {
    const found = PROJECTS.find((p) => p.id === projectId);

    return found
      ? Promise.resolve(found)
      : Promise.reject(new CompanyCamError('not_found', `No fake project ${projectId}`));
  }

  async listPhotos(token: string, projectId: string): Promise<Page<CompanyCamPhoto>> {
    const { photoCount } = await this.getProject(token, projectId);
    const items = Array.from({ length: photoCount ?? 0 }, (_, index) => ({
      id: `${projectId}${index + 1}`,
      usable: true,
      urls: [`fake:${projectId}/${index + 1}`],
      takenBy: 'Demo crew',
      capturedAt: new Date(Date.UTC(2026, 11, 1, 15, 30 - index)),
    }));

    return { items, nextCursor: null };
  }

  download(url: string): Promise<Uint8Array> {
    return Promise.resolve(placeholderPng(Number(url.split('/').at(-1))));
  }

  createWebhook(): Promise<string> {
    return Promise.resolve('1');
  }

  deleteWebhook(): Promise<void> {
    return Promise.resolve();
  }
}

function project(id: string, name: string, address: string, photoCount: number): CompanyCamProject {
  return { id, name, address, photoCount, url: null, archived: false };
}

function tokens(): CompanyCamTokens {
  return {
    accessToken: 'fake-access',
    refreshToken: 'fake-refresh',
    expiresAt: new Date(Date.now() + 86_400_000),
  };
}

/** A plain sky-over-lawn picture, 320 x 200, a little different per photo. */
function placeholderPng(seed: number): Uint8Array {
  const [width, height] = [320, 200];
  const rows = Array.from({ length: height }, (_, y) => {
    const color = y < 90 + seed * 10 ? [135, 190, 235 - seed * 10] : [70 + seed * 10, 130, 60];

    return Buffer.concat([Buffer.from([0]), Buffer.alloc(width * 3, Buffer.from(color))]);
  });
  const header = Buffer.alloc(13);

  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(Buffer.concat(rows))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function chunk(type: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const length = Buffer.alloc(4);
  const checksum = Buffer.alloc(4);

  length.writeUInt32BE(data.length);
  checksum.writeUInt32BE(crc32(body));

  return Buffer.concat([length, body, checksum]);
}
