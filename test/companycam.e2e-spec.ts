import { eq } from 'drizzle-orm';

import {
  auditEvents,
  companycamConnections,
  companycamProjectLinks,
  jobs,
} from '../src/database/schema/index.js';
import { AccountDeletionWorker } from '../src/modules/accounts/account-deletion.worker.js';
import { CompanyCamScanner } from '../src/modules/companycam/companycam-scanner.js';
import { signCompanyCamWebhook } from '../src/modules/companycam/webhook-signature.js';
import { CompanyCamServer, HEIC, JPEG } from './fakes/companycam-server.js';
import {
  addMember,
  createCompany,
  createTestApp,
  newUser,
  waitFor,
  type TestApp,
  type TestUser,
} from './helpers.js';

const ENV = {
  COMPANYCAM_CLIENT_ID: 'test-client',
  COMPANYCAM_CLIENT_SECRET: 'test-secret',
  COMPANYCAM_MAX_PHOTOS_PER_PROJECT: '4',
  MEDIA_MAX_UPLOAD_BYTES: '1000',
  PUBLIC_API_BASE_URL: 'https://api.nechtr.test',
};

describe('CompanyCam photo sync', () => {
  const cam = new CompanyCamServer();
  const savedEnv = { ...process.env };
  let t: TestApp;
  let owner: TestUser;
  let companyId: string;
  let headers: Record<string, string>;

  beforeAll(async () => {
    await cam.start();
    Object.assign(process.env, ENV, { COMPANYCAM_URL: cam.url });
    t = await createTestApp({ worker: true });
  });
  afterAll(async () => {
    await t.close();
    await cam.stop();
    process.env = savedEnv;
  });
  beforeEach(async () => {
    owner = newUser();
    companyId = await createCompany(t, owner);
    headers = { ...owner.auth, 'X-Company-Id': companyId };
    cam.projects.clear();
    cam.webhooks.clear();
    cam.requests = [];
    cam.failFilesWith = null;
    cam.tokenLifetimeSeconds = 86_400;
    cam.account = { id: '700', name: 'Glow Co on CompanyCam' };
    cam.projects.set('501', { name: 'Oak Hill', photos: [] });
  });

  async function startConnect(as = headers): Promise<URL> {
    const res = await t.http.post('/v1/integrations/companycam/connect').set(as).expect(200);

    return new URL(res.body.authorizeUrl);
  }

  async function connect(): Promise<void> {
    const state = (await startConnect()).searchParams.get('state');

    await t.http
      .post('/v1/integrations/companycam/complete')
      .set(headers)
      .send({ code: cam.approve(), state })
      .expect(200);
  }

  async function createProject(): Promise<string> {
    const res = await t.http.post('/v1/projects').set(headers).send({ name: 'Job' }).expect(201);

    return res.body.id;
  }

  async function linkProject(projectId: string, body: Record<string, unknown> = {}) {
    await t.http
      .put(`/v1/projects/${projectId}/companycam`)
      .set(headers)
      .send({ companyCamProjectId: '501', ...body })
      .expect(200);

    return settled(projectId);
  }

  /** The link once no sync is waiting or running. */
  function settled(projectId: string) {
    return waitFor(async () => {
      const res = await t.http.get(`/v1/projects/${projectId}/companycam`).set(headers).expect(200);

      return res.body.syncing ? undefined : res.body;
    });
  }

  async function mediaOf(projectId: string): Promise<{ id: string; contentType: string }[]> {
    return (await t.http.get(`/v1/projects/${projectId}/media`).set(headers).expect(200)).body;
  }

  function photo(id: string) {
    return { id, files: { original: JPEG } };
  }

  function sendWebhook(event: Record<string, unknown>, options: { token?: string } = {}) {
    const [hook] = [...cam.webhooks.values()];
    const body = JSON.stringify({ created_at: 1, webhook_id: 1, ...event });

    return t.http
      .post(new URL(hook!.url).pathname)
      .set('Content-Type', 'application/json')
      .set('X-CompanyCam-Signature', signCompanyCamWebhook(body, options.token ?? hook!.token))
      .send(body);
  }

  it('connects an account with OAuth and keeps its tokens encrypted', async () => {
    const before = await t.http.get('/v1/integrations/companycam').set(headers).expect(200);

    expect(before.body).toMatchObject({ available: true, status: 'not_connected' });

    const url = await startConnect();

    expect(url.origin + url.pathname).toBe(`${cam.url}/oauth/authorize`);
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      client_id: 'test-client',
      response_type: 'code',
      redirect_uri: 'http://localhost:5173/settings/integrations/companycam',
      scope: 'companies:read projects:read photos:read webhooks:write webhooks:destroy',
    });

    await connect();

    const after = await t.http.get('/v1/integrations/companycam').set(headers).expect(200);

    expect(after.body).toMatchObject({
      status: 'active',
      accountName: 'Glow Co on CompanyCam',
      liveUpdates: true,
    });

    const [row] = await t.db.system((tx) =>
      tx.select().from(companycamConnections).where(eq(companycamConnections.companyId, companyId)),
    );
    const [hook] = [...cam.webhooks.values()];

    expect(hook).toMatchObject({
      url: `https://api.nechtr.test/v1/webhooks/companycam/${row!.id}`,
      scopes: ['photo.created', 'photo.updated'],
    });
    expect(JSON.stringify(row)).not.toMatch(/access-|refresh-/);
    expect(JSON.stringify(row)).not.toContain(hook!.token);
  });

  it('refuses an approval another user started, a used code, and roles without settings', async () => {
    const other = newUser();

    await addMember(t, companyId, other, 'admin');
    const state = (await startConnect({ ...headers, ...other.auth })).searchParams.get('state');
    const stolen = await t.http
      .post('/v1/integrations/companycam/complete')
      .set(headers)
      .send({ code: cam.approve(), state })
      .expect(400);

    expect(stolen.body.code).toBe('invalid_state');

    const mine = (await startConnect()).searchParams.get('state');
    const used = await t.http
      .post('/v1/integrations/companycam/complete')
      .set(headers)
      .send({ code: 'used-before', state: mine })
      .expect(400);

    expect(used.body.code).toBe('companycam_code_rejected');

    const designer = newUser();

    await addMember(t, companyId, designer, 'designer');
    await t.http
      .post('/v1/integrations/companycam/connect')
      .set({ ...headers, ...designer.auth })
      .expect(403);
  });

  it('asks for a connection before anything else', async () => {
    const projectId = await createProject();
    const search = await t.http
      .get('/v1/integrations/companycam/projects')
      .set(headers)
      .expect(409);
    const link = await t.http
      .put(`/v1/projects/${projectId}/companycam`)
      .set(headers)
      .send({ companyCamProjectId: '501' })
      .expect(409);

    expect([search.body.code, link.body.code]).toEqual([
      'companycam_not_connected',
      'companycam_not_connected',
    ]);
  });

  it('links a project and brings every usable photo in once, ready for a scene', async () => {
    await connect();
    cam.projects.get('501')!.photos = [
      photo('9'),
      { id: '8', files: { original: HEIC, web: JPEG } },
      { id: '7', files: { original: Buffer.concat([JPEG, Buffer.alloc(2000)]) } },
      { id: '6', files: { original: HEIC } },
      { ...photo('5'), processingStatus: 'processing' },
    ];

    const found = await t.http
      .get('/v1/integrations/companycam/projects?q=oak')
      .set(headers)
      .expect(200);

    expect(found.body.items).toEqual([
      {
        id: '501',
        name: 'Oak Hill',
        address: '12 Oak Hill Dr, Austin, TX 78704',
        photoCount: 5,
        url: 'https://app.companycam.com/projects/501',
        archived: false,
      },
    ]);

    const projectId = await createProject();
    const link = await linkProject(projectId);

    expect(link).toMatchObject({ photosImported: 2, photosSkipped: 2, lastError: null });
    expect(link.lastSyncedAt).not.toBeNull();

    const media = await mediaOf(projectId);

    expect(media).toHaveLength(2);
    expect(media[0]).toMatchObject({ kind: 'site_photo', status: 'ready' });

    const scene = await t.http
      .post(`/v1/projects/${projectId}/scenes`)
      .set(headers)
      .send({ name: 'Front' })
      .expect(201);

    await t.http
      .put(`/v1/projects/${projectId}/scenes/${scene.body.id}/photo`)
      .set(headers)
      .send({ mediaId: media[0]!.id, version: 1 })
      .expect(200);

    // Photo 5 is processed by now; the others are not downloaded again.
    cam.projects.get('501')!.photos[4]!.processingStatus = 'processed';
    cam.requests = [];
    await t.http.post(`/v1/projects/${projectId}/companycam/sync`).set(headers).expect(202);
    expect(await settled(projectId)).toMatchObject({ photosImported: 3, photosSkipped: 2 });
    expect(cam.requests.filter((r) => r.includes('/files/'))).toEqual(['GET /files/5/original']);

    const history = await t.db.system((tx) =>
      tx.select().from(auditEvents).where(eq(auditEvents.projectId, projectId)),
    );

    expect(history.map((event) => event.action)).toEqual(
      expect.arrayContaining(['companycam.project_linked', 'companycam.photos_imported']),
    );
  });

  it('stops at the photo limit and refuses a project the account does not have', async () => {
    await connect();
    cam.projects.get('501')!.photos = ['6', '5', '4', '3', '2', '1'].map(photo);
    const projectId = await createProject();

    expect(await linkProject(projectId)).toMatchObject({ photosImported: 4, photoLimit: 4 });

    const missing = await t.http
      .put(`/v1/projects/${projectId}/companycam`)
      .set(headers)
      .send({ companyCamProjectId: '999' })
      .expect(422);

    expect(missing.body.code).toBe('companycam_project_not_found');
  });

  it('syncs when CompanyCam reports a photo, and only for a signed call', async () => {
    await connect();
    const projectId = await createProject();
    const manualId = await createProject();

    await linkProject(projectId);
    await linkProject(manualId, { autoSync: false });
    cam.projects.get('501')!.photos = [photo('1')];
    const event = { event_type: 'photo.created', payload: { id: '1', project_id: '501' } };

    const forged = await sendWebhook(event, { token: 'guess' }).expect(400);

    expect(forged.body.code).toBe('invalid_signature');
    expect((await sendWebhook(event).expect(200)).body).toEqual({ received: true, queued: 1 });
    expect(await settled(projectId)).toMatchObject({ photosImported: 1 });
    expect(await settled(manualId)).toMatchObject({ photosImported: 0 });

    const elsewhere = { event_type: 'photo.created', payload: { id: '2', project_id: '502' } };

    expect((await sendWebhook(elsewhere).expect(200)).body.queued).toBe(0);
    expect((await sendWebhook({ event_type: 'comment.created' }).expect(200)).body.queued).toBe(0);
  });

  it('queues one sync for a burst of calls', async () => {
    await connect();
    const projectId = await createProject();

    await linkProject(projectId);

    const [link] = await t.db.system((tx) =>
      tx
        .select()
        .from(companycamProjectLinks)
        .where(eq(companycamProjectLinks.projectId, projectId)),
    );

    // As if the last sync were still waiting for a worker.
    await t.db.system((tx) =>
      tx.update(jobs).set({ status: 'queued' }).where(eq(jobs.id, link!.syncJobId!)),
    );
    const event = { event_type: 'photo.created', payload: { project_id: '501' } };

    await Promise.all([sendWebhook(event), sendWebhook(event), sendWebhook(event)]);

    const queued = await t.db.system((tx) =>
      tx.select().from(jobs).where(eq(jobs.companyId, companyId)),
    );

    expect(queued.filter((job) => job.type === 'companycam.sync')).toHaveLength(1);
  });

  it('refreshes tokens that ran out or were dropped, once for parallel calls', async () => {
    cam.tokenLifetimeSeconds = 1;
    await connect();
    cam.tokenLifetimeSeconds = 86_400;
    cam.requests = [];

    const search = () =>
      t.http.get('/v1/integrations/companycam/projects').set(headers).expect(200);

    await Promise.all([search(), search(), search()]);
    expect(cam.requests.filter((r) => r === 'POST /oauth/token')).toHaveLength(1);

    cam.dropAccessTokens();
    await search();
    expect(cam.requests.filter((r) => r === 'POST /oauth/token')).toHaveLength(2);
  });

  it('asks to reconnect when CompanyCam revoked access, then carries on', async () => {
    await connect();
    const projectId = await createProject();

    await linkProject(projectId);
    cam.revokeAll();

    // The worker finds out first.
    await t.http.post(`/v1/projects/${projectId}/companycam/sync`).set(headers).expect(202);
    expect((await settled(projectId)).lastError).toContain('Connect the account again');

    const status = await t.http.get('/v1/integrations/companycam').set(headers).expect(200);

    expect(status.body.status).toBe('needs_reconnect');

    const refused = await t.http
      .post(`/v1/projects/${projectId}/companycam/sync`)
      .set(headers)
      .expect(409);

    expect(refused.body.code).toBe('companycam_needs_reconnect');

    cam.projects.get('501')!.photos = [photo('1')];
    await connect();
    await t.http.post(`/v1/projects/${projectId}/companycam/sync`).set(headers).expect(202);
    expect(await settled(projectId)).toMatchObject({ photosImported: 1, lastError: null });
    // The first webhook was replaced, not doubled.
    expect(cam.webhooks.size).toBe(1);
  });

  it('retries photos it could not download instead of losing them', async () => {
    await connect();
    cam.projects.get('501')!.photos = [photo('1')];
    cam.failFilesWith = 503;
    const projectId = await createProject();

    await t.http
      .put(`/v1/projects/${projectId}/companycam`)
      .set(headers)
      .send({ companyCamProjectId: '501' })
      .expect(200);
    await waitFor(async () => (cam.requests.includes('GET /files/1/original') ? true : undefined));
    cam.failFilesWith = null;

    expect(await settled(projectId)).toMatchObject({ photosImported: 1, photosSkipped: 0 });
  });

  it('finds photos the webhooks missed, for open projects only', async () => {
    await connect();
    const projectId = await createProject();
    const lostId = await createProject();

    await linkProject(projectId);
    await linkProject(lostId);
    await t.http
      .patch(`/v1/projects/${lostId}`)
      .set(headers)
      .send({ stage: 'lost', version: 1 })
      .expect(200);
    cam.projects.get('501')!.photos = [photo('1')];
    const scanner = t.app.get(CompanyCamScanner);

    await scanner.scan();
    expect(await settled(projectId)).toMatchObject({ photosImported: 0 });

    await t.db.system((tx) =>
      tx
        .update(companycamProjectLinks)
        .set({ lastQueuedAt: new Date(Date.now() - 7_200_000) })
        .where(eq(companycamProjectLinks.companyId, companyId)),
    );
    await scanner.scan();
    expect(await settled(projectId)).toMatchObject({ photosImported: 1 });
    expect(await settled(lostId)).toMatchObject({ photosImported: 0 });
  });

  it('keeps photos after unlinking and disconnecting, and forgets the tokens', async () => {
    await connect();
    cam.projects.get('501')!.photos = [photo('1')];
    const projectId = await createProject();
    const otherId = await createProject();

    await linkProject(projectId);
    await linkProject(otherId);
    await t.http.delete(`/v1/projects/${projectId}/companycam`).set(headers).expect(204);

    const gone = await t.http.get(`/v1/projects/${projectId}/companycam`).set(headers).expect(404);

    expect(gone.body.code).toBe('companycam_link_not_found');
    expect(await mediaOf(projectId)).toHaveLength(1);

    const hookPath = new URL([...cam.webhooks.values()][0]!.url).pathname;

    await t.http.delete('/v1/integrations/companycam').set(headers).expect(204);
    expect(cam.webhooks.size).toBe(0);
    await t.http.post(hookPath).send({}).expect(400);
    expect(await mediaOf(otherId)).toHaveLength(1);

    const [row] = await t.db.system((tx) =>
      tx.select().from(companycamConnections).where(eq(companycamConnections.companyId, companyId)),
    );

    expect(row).toMatchObject({
      status: 'disconnected',
      accessTokenSealed: null,
      refreshTokenSealed: null,
      webhookTokenSealed: null,
    });

    // Another account's project ids mean something else, so old links go.
    cam.account = { id: '701', name: 'Other account' };
    await connect();
    await t.http.get(`/v1/projects/${otherId}/companycam`).set(headers).expect(404);
  });

  it('lets go of CompanyCam when the company closes with its last owner', async () => {
    await connect();
    await linkProject(await createProject());
    expect(cam.webhooks.size).toBe(1);

    await t.http
      .post('/v1/me/deletion')
      .set(owner.auth)
      .send({ confirm: 'DELETE', companies: [{ companyId, action: 'close' }] })
      .expect(200);
    await t.app.get(AccountDeletionWorker, { strict: false }).scan();

    const [row] = await t.db.system((tx) =>
      tx.select().from(companycamConnections).where(eq(companycamConnections.companyId, companyId)),
    );

    expect(row).toMatchObject({
      status: 'disconnected',
      accessTokenSealed: null,
      refreshTokenSealed: null,
      webhookTokenSealed: null,
    });
    expect(cam.webhooks.size).toBe(0);
  });
});
