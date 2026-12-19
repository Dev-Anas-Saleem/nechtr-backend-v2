import { createHash } from 'node:crypto';

import { PDFDocument } from 'pdf-lib';

import {
  addMember,
  createCatalogFixture,
  createCompany,
  createSceneWithPhoto,
  createTestApp,
  newUser,
  waitFor,
  type TestApp,
} from './helpers.js';

describe('documents (PDF generation)', () => {
  let t: TestApp;
  let headers: Record<string, string>;
  let companyId: string;
  let projectId: string;

  beforeAll(async () => {
    t = await createTestApp({ worker: true });
    const owner = newUser();

    companyId = await createCompany(t, owner, 'Glow Landscape Lighting');
    headers = { ...owner.auth, 'X-Company-Id': companyId };

    const customer = await t.http
      .post('/v1/customers')
      .set(headers)
      .send({ name: 'Pat Johnson', property: { addressLine1: '12 Oak Lane', city: 'Austin' } })
      .expect(201);
    const job = await createSceneWithPhoto(t, headers);

    projectId = job.projectId;
    await t.http
      .patch(`/v1/projects/${projectId}`)
      .set(headers)
      .send({ version: 1, name: 'Johnson residence', propertyId: customer.body.properties[0].id })
      .expect(200);

    const fixtureId = await createCatalogFixture(t);

    await t.http
      .post(`/v1/projects/${projectId}/scenes/${job.sceneId}/placements`)
      .set(headers)
      .send({ fixtureId, x: 0.5, y: 0.5, label: 'Oak tree' })
      .expect(201);
    await t.http
      .patch('/v1/companies/current/settings')
      .set(headers)
      .send({ version: 0, warrantyTerms: 'Lifetime on fixtures.', contactPhone: '+1 512 555 0100' })
      .expect(200);
  });
  afterAll(() => t.close());

  async function waitReady(id: string) {
    return waitFor(async () => {
      const res = await t.http.get(`/v1/documents/${id}`).set(headers).expect(200);

      return res.body.status === 'pending' ? undefined : res.body;
    });
  }

  it('renders a branded PDF in the worker, stores it and records its hash', async () => {
    const requested = await t.http
      .post(`/v1/projects/${projectId}/documents`)
      .set(headers)
      .set('Idempotency-Key', 'summary-1')
      .send({ kind: 'project_summary' })
      .expect(202);

    expect(requested.body.document).toMatchObject({
      status: 'pending',
      title: 'Lighting design: Johnson residence',
      downloadUrl: null,
    });
    expect(requested.body.document.customerId).toEqual(expect.any(String));

    const ready = await waitReady(requested.body.document.id);

    expect(ready).toMatchObject({ status: 'ready', pageCount: 1 });
    expect(ready.downloadUrl).toContain(`companies/${companyId}/documents/`);

    const stored = t.storage.objects.get(new URL(ready.downloadUrl).pathname.slice(1));
    const bytes = stored!.body!;

    expect(stored!.contentType).toBe('application/pdf');
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(ready.sha256);
    expect((await PDFDocument.load(bytes)).getTitle()).toBe('Lighting design: Johnson residence');

    // A retried request returns the same document.
    const again = await t.http
      .post(`/v1/projects/${projectId}/documents`)
      .set(headers)
      .set('Idempotency-Key', 'summary-1')
      .send({ kind: 'project_summary' })
      .expect(202);

    expect(again.body.document.id).toBe(requested.body.document.id);

    const list = await t.http.get(`/v1/projects/${projectId}/documents`).set(headers).expect(200);

    expect(list.body).toHaveLength(1);

    const history = await t.http
      .get(`/v1/audit-events?targetType=document&targetId=${ready.id}`)
      .set(headers)
      .expect(200);

    expect(history.body.items.map((e: { action: string }) => e.action)).toEqual([
      'document.rendered',
      'document.requested',
    ]);
  });

  it('refuses unknown kinds and missing projects', async () => {
    await t.http
      .post(`/v1/projects/${projectId}/documents`)
      .set(headers)
      .send({ kind: 'invoice' })
      .expect(422);
    await t.http
      .post(`/v1/projects/${crypto.randomUUID()}/documents`)
      .set(headers)
      .send({ kind: 'project_summary' })
      .expect(404);
  });

  it('lets viewers read documents, sales make them, and keeps installers and others out', async () => {
    const viewer = newUser();
    const installer = newUser();
    const sales = newUser();

    await addMember(t, companyId, viewer, 'viewer');
    await addMember(t, companyId, installer, 'installer');
    await addMember(t, companyId, sales, 'sales');
    const as = (user: typeof viewer) => ({ ...user.auth, 'X-Company-Id': companyId });
    const path = `/v1/projects/${projectId}/documents`;

    await t.http.get(path).set(as(viewer)).expect(200);
    await t.http.post(path).set(as(viewer)).send({ kind: 'project_summary' }).expect(403);
    await t.http.get(path).set(as(installer)).expect(403);
    await t.http.post(path).set(as(sales)).send({ kind: 'project_summary' }).expect(202);

    const mallory = newUser();
    const malloryCompany = await createCompany(t, mallory);
    const list = await t.http.get(path).set(headers).expect(200);

    await t.http
      .get(`/v1/documents/${list.body[0].id}`)
      .set({ ...mallory.auth, 'X-Company-Id': malloryCompany })
      .expect(404);
  });
});
