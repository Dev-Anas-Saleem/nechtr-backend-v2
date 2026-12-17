import { eq } from 'drizzle-orm';

import { fixtures } from '../src/database/schema/index.js';
import {
  addMember,
  createCatalogFixture,
  createCompany,
  createSceneWithPhoto,
  createTestApp,
  newUser,
  type TestApp,
} from './helpers.js';

describe('placing fixtures on a scene photo', () => {
  let t: TestApp;
  let headers: Record<string, string>;
  let companyId: string;
  let spotId: string;
  let pathId: string;

  beforeAll(async () => {
    t = await createTestApp();
    const owner = newUser();

    companyId = await createCompany(t, owner);
    headers = { ...owner.auth, 'X-Company-Id': companyId };
    spotId = await createCatalogFixture(t);
    pathId = await createCatalogFixture(t, { name: 'Path light', fixtureType: 'path' });
  });
  afterAll(() => t.close());

  it('places, moves, swaps and removes fixtures, with audit history', async () => {
    const { projectId, sceneId } = await createSceneWithPhoto(t, headers);
    const base = `/v1/projects/${projectId}/scenes/${sceneId}/placements`;

    const placed = await t.http
      .post(base)
      .set(headers)
      .send({ fixtureId: spotId, x: 0.25, y: 0.8, aimDeg: 10, label: 'Oak uplight' })
      .expect(201);

    expect(placed.body).toMatchObject({
      x: 0.25,
      y: 0.8,
      aimDeg: 10,
      label: 'Oak uplight',
      fixture: { id: spotId, fixtureType: 'spot', beamType: 'narrow_flood', active: true },
      version: 1,
    });

    const moved = await t.http
      .patch(`${base}/${placed.body.id}`)
      .set(headers)
      .send({ version: 1, x: 0.3, fixtureId: pathId, aimDeg: null })
      .expect(200);

    expect(moved.body).toMatchObject({ x: 0.3, aimDeg: null, version: 2 });
    expect(moved.body.fixture.id).toBe(pathId);

    const second = await t.http
      .post(base)
      .set(headers)
      .send({ fixtureId: spotId, x: 0.6, y: 0.7 })
      .expect(201);

    const list = await t.http.get(base).set(headers).expect(200);

    expect(list.body.map((p: { id: string }) => p.id)).toEqual([placed.body.id, second.body.id]);

    await t.http.delete(`${base}/${second.body.id}`).set(headers).expect(204);
    await t.http
      .patch(`${base}/${second.body.id}`)
      .set(headers)
      .send({ version: 1, x: 0.1 })
      .expect(404);

    const history = await t.http
      .get(`/v1/audit-events?projectId=${projectId}&targetType=fixture_placement`)
      .set(headers)
      .expect(200);

    expect(history.body.items.map((e: { action: string }) => e.action)).toEqual([
      'fixture.removed',
      'fixture.placed',
      'fixture.placement_changed',
      'fixture.placed',
    ]);
    expect(history.body.items[2].changes).toMatchObject({
      x: { from: 0.25, to: 0.3 },
      fixtureId: { from: spotId, to: pathId },
    });
  });

  it('needs a scene photo first', async () => {
    const project = await t.http.post('/v1/projects').set(headers).send({ name: 'No photo' });
    const scene = await t.http
      .post(`/v1/projects/${project.body.id}/scenes`)
      .set(headers)
      .send({ name: 'Back' });
    const res = await t.http
      .post(`/v1/projects/${project.body.id}/scenes/${scene.body.id}/placements`)
      .set(headers)
      .send({ fixtureId: spotId, x: 0.5, y: 0.5 })
      .expect(409);

    expect(res.body.code).toBe('scene_has_no_photo');
  });

  it('refuses retired or unknown fixtures and positions off the photo', async () => {
    const { projectId, sceneId } = await createSceneWithPhoto(t, headers);
    const base = `/v1/projects/${projectId}/scenes/${sceneId}/placements`;
    const retired = await createCatalogFixture(t);

    await t.db.system((tx) =>
      tx.update(fixtures).set({ active: false }).where(eq(fixtures.id, retired)),
    );

    const res = await t.http
      .post(base)
      .set(headers)
      .send({ fixtureId: retired, x: 0.5, y: 0.5 })
      .expect(422);

    expect(res.body).toMatchObject({ code: 'fixture_unavailable', fixtureIds: [retired] });

    const off = await t.http
      .post(base)
      .set(headers)
      .send({ fixtureId: spotId, x: 1.5, y: -0.1 })
      .expect(422);

    expect(off.body.errors.map((e: { field: string }) => e.field).sort()).toEqual(['x', 'y']);
  });

  it('keeps a placement visible after its fixture is retired', async () => {
    const fixtureId = await createCatalogFixture(t);
    const { projectId, sceneId } = await createSceneWithPhoto(t, headers);
    const base = `/v1/projects/${projectId}/scenes/${sceneId}/placements`;

    await t.http.post(base).set(headers).send({ fixtureId, x: 0.5, y: 0.5 }).expect(201);
    await t.db.system((tx) =>
      tx.update(fixtures).set({ active: false }).where(eq(fixtures.id, fixtureId)),
    );
    const list = await t.http.get(base).set(headers).expect(200);

    expect(list.body[0].fixture).toMatchObject({ id: fixtureId, active: false });
  });

  it('enforces roles and company boundaries', async () => {
    const { projectId, sceneId } = await createSceneWithPhoto(t, headers);
    const base = `/v1/projects/${projectId}/scenes/${sceneId}/placements`;
    const sales = newUser();
    const mallory = newUser();

    await addMember(t, companyId, sales, 'sales');
    const malloryCompany = await createCompany(t, mallory);

    await t.http
      .get(base)
      .set({ ...sales.auth, 'X-Company-Id': companyId })
      .expect(200);
    await t.http
      .post(base)
      .set({ ...sales.auth, 'X-Company-Id': companyId })
      .send({ fixtureId: spotId, x: 0.5, y: 0.5 })
      .expect(403);
    await t.http
      .get(base)
      .set({ ...mallory.auth, 'X-Company-Id': malloryCompany })
      .expect(404);
  });
});
