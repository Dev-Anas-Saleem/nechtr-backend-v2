import { newId } from '../src/common/ids.js';
import { accessories, fixtureBrands } from '../src/database/schema/index.js';
import {
  addMember,
  createCatalogFixture,
  createCompany,
  createSceneWithPhoto,
  createTestApp,
  newUser,
  type TestApp,
  type TestUser,
} from './helpers.js';

interface Line {
  id: string;
  itemType: string;
  fixture: { id: string } | null;
  accessory: { id: string } | null;
  description: string | null;
  quantity: number;
  source: string;
  ruleId: string | null;
  explanation: string | null;
  version: number;
}

interface Bom {
  id: string;
  version: number;
  lines: Line[];
}

describe('bills of materials', () => {
  let t: TestApp;
  let owner: TestUser;
  let viewer: TestUser;
  let companyId: string;
  let projectId: string;
  let sceneId: string;
  let spotId: string;
  let pathId: string;
  let connectorId: string;
  let stakeId: string;
  let base: string;

  function as(user: TestUser) {
    return { ...user.auth, 'X-Company-Id': companyId };
  }

  async function place(fixtureId: string, count: number): Promise<void> {
    for (let i = 0; i < count; i += 1) {
      await t.http
        .post(`/v1/projects/${projectId}/scenes/${sceneId}/placements`)
        .set(as(owner))
        .send({ fixtureId, x: 0.1 * (i + 1), y: 0.5 })
        .expect(201);
    }
  }

  function summarize(bom: Bom): string[] {
    return bom.lines.map((line) => {
      const item =
        line.fixture?.id === spotId
          ? 'spot'
          : line.fixture?.id === pathId
            ? 'path'
            : line.accessory?.id === connectorId
              ? 'connector'
              : line.accessory?.id === stakeId
                ? 'stake'
                : line.description;

      return `${item} ${line.quantity} ${line.source}`;
    });
  }

  beforeAll(async () => {
    t = await createTestApp();
    owner = newUser();
    viewer = newUser();
    companyId = await createCompany(t, owner);
    await addMember(t, companyId, viewer, 'viewer');
    ({ projectId, sceneId } = await createSceneWithPhoto(t, as(owner)));
    base = `/v1/projects/${projectId}/boms`;
    spotId = await createCatalogFixture(t, { name: 'A spot', wattage: 10 });
    pathId = await createCatalogFixture(t, { name: 'B path', fixtureType: 'path', wattage: 3 });

    const brandId = newId();

    connectorId = newId();
    stakeId = newId();
    await t.db.system(async (tx) => {
      await tx.insert(fixtureBrands).values({ id: brandId, name: `Parts ${brandId}` });
      await tx.insert(accessories).values([
        { id: connectorId, brandId, model: 'CN', name: 'Connector', kind: 'connector' },
        { id: stakeId, brandId, model: 'ST', name: 'Stake', kind: 'stake' },
      ]);
    });

    for (const body of [
      { name: 'Connectors', accessoryId: connectorId, mode: 'per_fixture' },
      { name: 'Stakes', fixtureType: 'spot', accessoryId: stakeId, mode: 'per_fixture' },
    ]) {
      await t.http.post('/v1/bom/bundle-rules').set(as(owner)).send(body).expect(201);
    }

    await place(spotId, 3);
    await place(pathId, 1);
  });
  afterAll(() => t.close());

  let bom: Bom;

  it('starts from the design and adds bundle lines', async () => {
    const res = await t.http
      .post(base)
      .set(as(owner))
      .send({ name: 'Front yard, option A' })
      .expect(201);

    bom = res.body as Bom;
    expect(summarize(bom)).toEqual([
      'spot 3 design',
      'path 1 design',
      'connector 4 bundle',
      'stake 3 bundle',
    ]);
    expect(bom.lines.find((l) => l.accessory?.id === connectorId)!.explanation).toBe(
      '1 per fixture × 4 fixtures',
    );
  });

  it('starts empty when asked', async () => {
    const res = await t.http
      .post(base)
      .set(as(owner))
      .send({ name: 'Blank', fromDesign: false })
      .expect(201);

    expect(res.body.lines).toEqual([]);
  });

  it('recomputes bundle lines when fixture lines change', async () => {
    const res = await t.http
      .post(`${base}/${bom.id}/lines`)
      .set(as(owner))
      .send({ fixtureId: pathId, quantity: 2, notes: 'side yard' })
      .expect(201);

    bom = res.body as Bom;
    expect(summarize(bom)).toContain('path 2 manual');
    expect(summarize(bom)).toContain('connector 6 bundle');

    const custom = await t.http
      .post(`${base}/${bom.id}/lines`)
      .set(as(owner))
      .send({ description: 'Trenching, 40 ft', quantity: 1 })
      .expect(201);

    bom = custom.body as Bom;
    expect(summarize(bom).at(-1)).toBe('Trenching, 40 ft 1 manual');
  });

  it('keeps a bundle line the contractor changed', async () => {
    const connector = bom.lines.find((l) => l.accessory?.id === connectorId)!;
    const res = await t.http
      .patch(`${base}/${bom.id}/lines/${connector.id}`)
      .set(as(owner))
      .send({ quantity: 10, version: connector.version })
      .expect(200);

    bom = res.body as Bom;
    expect(summarize(bom)).toContain('connector 10 manual');

    const more = await t.http
      .post(`${base}/${bom.id}/lines`)
      .set(as(owner))
      .send({ fixtureId: spotId, quantity: 1 })
      .expect(201);

    bom = more.body as Bom;

    const connectors = bom.lines.filter((l) => l.accessory?.id === connectorId);

    expect(connectors.map((l) => `${l.quantity} ${l.source}`)).toEqual(['10 manual']);
    expect(summarize(bom)).toContain('stake 4 bundle');
  });

  it('refuses to delete a bundle line', async () => {
    const stake = bom.lines.find((l) => l.accessory?.id === stakeId)!;
    const res = await t.http
      .delete(`${base}/${bom.id}/lines/${stake.id}`)
      .set(as(owner))
      .expect(409);

    expect(res.body.code).toBe('bundle_line');
  });

  it('syncs the design again without touching other lines', async () => {
    await place(spotId, 1);

    const res = await t.http.post(`${base}/${bom.id}/sync-design`).set(as(owner)).expect(200);

    bom = res.body as Bom;
    expect(summarize(bom)).toEqual([
      'spot 4 design',
      'spot 1 manual',
      'path 1 design',
      'path 2 manual',
      'connector 10 manual',
      'stake 5 bundle',
      'Trenching, 40 ft 1 manual',
    ]);
  });

  it('exports CSV', async () => {
    const res = await t.http.get(`${base}/${bom.id}/export.csv`).set(as(viewer)).expect(200);

    expect(res.headers['content-type']).toMatch(/text\/csv/);
    expect(res.headers['content-disposition']).toBe(
      'attachment; filename="Front-yard-option-A.csv"',
    );

    const rows = res.text.trim().split('\r\n');

    expect(rows[0]).toBe('Type,Brand,Model,Name,Quantity,Unit,Source,Notes');
    expect(rows).toContain('custom,,,"Trenching, 40 ft",1,each,manual,');
    expect(rows).toHaveLength(8);
  });

  it('checks versions and permissions, and keeps BOMs inside the company', async () => {
    await t.http
      .patch(`${base}/${bom.id}`)
      .set(as(owner))
      .send({ name: 'Renamed', version: 1 })
      .expect(409);

    const renamed = await t.http
      .patch(`${base}/${bom.id}`)
      .set(as(owner))
      .send({ name: 'Renamed', version: bom.version })
      .expect(200);

    expect(renamed.body.name).toBe('Renamed');
    await t.http.get(base).set(as(viewer)).expect(200);
    await t.http.post(base).set(as(viewer)).send({}).expect(403);

    const other = newUser();
    const otherCompany = await createCompany(t, other, 'Other Co');

    await t.http
      .get(`${base}/${bom.id}`)
      .set({ ...other.auth, 'X-Company-Id': otherCompany })
      .expect(404);
  });

  it('records history and deletes', async () => {
    const history = await t.http
      .get(`/v1/audit-events?projectId=${projectId}&targetType=bom`)
      .set(as(owner))
      .expect(200);
    const actions = history.body.items.map((e: { action: string }) => e.action);

    expect(actions).toEqual(
      expect.arrayContaining(['bom.created', 'bom.design_synced', 'bom.updated']),
    );

    await t.http.delete(`${base}/${bom.id}`).set(as(owner)).expect(204);
    await t.http.get(`${base}/${bom.id}`).set(as(owner)).expect(404);
  });
});
