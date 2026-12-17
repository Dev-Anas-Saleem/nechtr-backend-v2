import { newId } from '../src/common/ids.js';
import { addMember, createCompany, createTestApp, newUser, type TestApp } from './helpers.js';

describe('projects and scenes', () => {
  let t: TestApp;
  let headers: Record<string, string>;
  let companyId: string;

  beforeAll(async () => {
    t = await createTestApp();
    const owner = newUser();

    companyId = await createCompany(t, owner);
    headers = { ...owner.auth, 'X-Company-Id': companyId };
  });
  afterAll(() => t.close());

  async function createProject(body: Record<string, unknown> = {}) {
    const res = await t.http
      .post('/v1/projects')
      .set(headers)
      .send({ name: 'Johnson residence', ...body })
      .expect(201);

    return res.body as { id: string; version: number; [key: string]: unknown };
  }

  it('creates, reads, updates and deletes a project, with audit history', async () => {
    const created = await createProject({
      clientName: 'Pat Johnson',
      clientEmail: 'pat@example.com',
      address: '12 Oak Lane',
      latitude: 30.2672,
      longitude: -97.7431,
    });

    expect(created).toMatchObject({ status: 'draft', clientName: 'Pat Johnson', version: 1 });

    await t.http.get(`/v1/projects/${created.id}`).set(headers).expect(200);

    const updated = await t.http
      .patch(`/v1/projects/${created.id}`)
      .set(headers)
      .send({ version: 1, status: 'presented', clientEmail: null })
      .expect(200);

    expect(updated.body).toMatchObject({ status: 'presented', clientEmail: null, version: 2 });

    const stale = await t.http
      .patch(`/v1/projects/${created.id}`)
      .set(headers)
      .send({ version: 1, name: 'Other' })
      .expect(409);

    expect(stale.body.code).toBe('version_conflict');
    expect(stale.body.current.version).toBe(2);

    await t.http.delete(`/v1/projects/${created.id}`).set(headers).expect(204);
    const gone = await t.http.get(`/v1/projects/${created.id}`).set(headers).expect(404);

    expect(gone.body.code).toBe('project_not_found');

    const history = await t.http
      .get(`/v1/audit-events?projectId=${created.id}`)
      .set(headers)
      .expect(200);

    expect(history.body.items.map((e: { action: string }) => e.action)).toEqual([
      'project.deleted',
      'project.updated',
      'project.created',
    ]);
    expect(history.body.items[1].changes).toEqual({
      status: { from: 'draft', to: 'presented' },
      clientEmail: { from: 'pat@example.com', to: null },
    });
  });

  it('treats a repeated client-made id as a replay of the first create', async () => {
    const id = newId();
    const first = await createProject({ id, name: 'Offline project' });
    const again = await createProject({ id, name: 'Offline project (retry)' });

    expect(again).toEqual(first);
  });

  it('refuses an id another company already used', async () => {
    const other = newUser();
    const otherCompany = await createCompany(t, other);
    const id = newId();

    await createProject({ id });
    const res = await t.http
      .post('/v1/projects')
      .set({ ...other.auth, 'X-Company-Id': otherCompany })
      .send({ id, name: 'Clash' })
      .expect(409);

    expect(res.body.code).toBe('id_conflict');
  });

  it('requires latitude and longitude together', async () => {
    const res = await t.http
      .post('/v1/projects')
      .set(headers)
      .send({ name: 'Half a location', latitude: 30 })
      .expect(422);

    expect(res.body.code).toBe('validation_failed');
  });

  it('lists, filters, searches and paginates projects', async () => {
    const sara = newUser();
    const company = await createCompany(t, sara);
    const h = { ...sara.auth, 'X-Company-Id': company };

    for (const [name, clientName, status] of [
      ['Front gardens', 'Lee', 'draft'],
      ['Pool deck', 'Nguyen', 'won'],
      ['Backyard 100%', 'Lee', 'won'],
    ]) {
      await t.http.post('/v1/projects').set(h).send({ name, clientName, status }).expect(201);
    }

    const won = await t.http.get('/v1/projects?status=won').set(h).expect(200);

    expect(won.body.items.map((p: { name: string }) => p.name)).toEqual([
      'Backyard 100%',
      'Pool deck',
    ]);

    const lee = await t.http.get('/v1/projects?q=lee').set(h).expect(200);

    expect(lee.body.items).toHaveLength(2);

    const literal = await t.http.get('/v1/projects?q=100%25').set(h).expect(200);

    expect(literal.body.items.map((p: { name: string }) => p.name)).toEqual(['Backyard 100%']);

    const first = await t.http.get('/v1/projects?limit=2').set(h).expect(200);
    const second = await t.http
      .get(`/v1/projects?limit=2&cursor=${first.body.nextCursor}`)
      .set(h)
      .expect(200);

    expect(first.body.items).toHaveLength(2);
    expect(second.body.items).toHaveLength(1);
    expect(second.body.nextCursor).toBeNull();
  });

  it('manages scenes in display order', async () => {
    const project = await createProject();
    const base = `/v1/projects/${project.id}/scenes`;
    const front = await t.http.post(base).set(headers).send({ name: 'Front yard' }).expect(201);
    const back = await t.http.post(base).set(headers).send({ name: 'Back patio' }).expect(201);

    expect(front.body.position).toBe(0);
    expect(back.body.position).toBe(1);

    await t.http
      .patch(`${base}/${back.body.id}`)
      .set(headers)
      .send({ version: 1, position: 0 })
      .expect(200);
    await t.http
      .patch(`${base}/${front.body.id}`)
      .set(headers)
      .send({ version: 1, position: 1 })
      .expect(200);

    const list = await t.http.get(base).set(headers).expect(200);

    expect(list.body.map((s: { name: string }) => s.name)).toEqual(['Back patio', 'Front yard']);

    await t.http.delete(`${base}/${front.body.id}`).set(headers).expect(204);
    await t.http.get(`${base}/${front.body.id}`).set(headers).expect(404);

    const history = await t.http
      .get(`/v1/audit-events?projectId=${project.id}&targetType=scene`)
      .set(headers)
      .expect(200);

    expect(history.body.items).toHaveLength(5);
  });

  it('hides scenes of a deleted project', async () => {
    const project = await createProject();

    await t.http
      .post(`/v1/projects/${project.id}/scenes`)
      .set(headers)
      .send({ name: 'Driveway' })
      .expect(201);
    await t.http.delete(`/v1/projects/${project.id}`).set(headers).expect(204);
    const res = await t.http.get(`/v1/projects/${project.id}/scenes`).set(headers).expect(404);

    expect(res.body.code).toBe('project_not_found');
  });

  it('enforces role permissions', async () => {
    const project = await createProject();
    const viewer = newUser();
    const sales = newUser();
    const designer = newUser();

    await addMember(t, companyId, viewer, 'viewer');
    await addMember(t, companyId, sales, 'sales');
    await addMember(t, companyId, designer, 'designer');
    const as = (user: typeof viewer) => ({ ...user.auth, 'X-Company-Id': companyId });

    await t.http.get(`/v1/projects/${project.id}`).set(as(viewer)).expect(200);
    await t.http.post('/v1/projects').set(as(viewer)).send({ name: 'x' }).expect(403);
    await t.http.post('/v1/projects').set(as(sales)).send({ name: 'x' }).expect(403);
    await t.http.post('/v1/projects').set(as(designer)).send({ name: 'x' }).expect(201);
    await t.http.delete(`/v1/projects/${project.id}`).set(as(designer)).expect(403);
  });

  it("does not show another company's projects", async () => {
    const project = await createProject();
    const mallory = newUser();
    const malloryCompany = await createCompany(t, mallory);
    const h = { ...mallory.auth, 'X-Company-Id': malloryCompany };

    await t.http.get(`/v1/projects/${project.id}`).set(h).expect(404);
    await t.http.post(`/v1/projects/${project.id}/scenes`).set(h).send({ name: 'x' }).expect(404);
    const list = await t.http.get('/v1/projects').set(h).expect(200);

    expect(list.body.items).toEqual([]);
  });
});
