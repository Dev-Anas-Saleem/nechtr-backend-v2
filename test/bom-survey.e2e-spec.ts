import { newId } from '../src/common/ids.js';
import { accessories, fixtureBrands } from '../src/database/schema/index.js';
import {
  createCatalogFixture,
  createCompany,
  createTestApp,
  newUser,
  type TestApp,
} from './helpers.js';

interface Line {
  id: string;
  itemType: string;
  accessory: { id: string } | null;
  description: string | null;
  quantity: number;
  source: string;
  explanation: string | null;
  version: number;
}

describe('BOM lines from the site survey', () => {
  let t: TestApp;
  let headers: Record<string, string>;
  let fixtureId: string;
  let transformerModel: string;
  let wire12: string;
  let ruleWire: string;
  let connector: string;

  beforeAll(async () => {
    t = await createTestApp();
    const owner = newUser();
    const companyId = await createCompany(t, owner);

    headers = { ...owner.auth, 'X-Company-Id': companyId };
    fixtureId = await createCatalogFixture(t, { fixtureType: 'path', wattage: 4 });

    const brandId = newId();

    transformerModel = newId();
    wire12 = newId();
    ruleWire = newId();
    connector = newId();
    await t.db.system(async (tx) => {
      await tx.insert(fixtureBrands).values({ id: brandId, name: `Survey parts ${brandId}` });
      await tx.insert(accessories).values([
        {
          id: transformerModel,
          brandId,
          model: 'TR-150',
          name: '150 W transformer',
          kind: 'transformer',
          capacityW: 150,
        },
        {
          id: wire12,
          brandId,
          model: 'W12',
          name: `A 12/2 cable ${brandId}`,
          kind: 'wire',
          unit: 'ft',
          gaugeAwg: 12,
          packSize: 250,
        },
        { id: ruleWire, brandId, model: 'RW', name: 'Rule cable', kind: 'wire', unit: 'ft' },
        { id: connector, brandId, model: 'CN', name: 'Connector', kind: 'connector' },
      ]);
    });

    for (const body of [
      { name: 'Cable per fixture', accessoryId: ruleWire, mode: 'per_fixture', quantity: 25 },
      { name: 'Connectors', accessoryId: connector, mode: 'per_fixture' },
    ]) {
      await t.http.post('/v1/bom/bundle-rules').set(headers).send(body).expect(201);
    }
  });
  afterAll(() => t.close());

  it('adds cable by gauge and transformers, and drops rule-based cable', async () => {
    const project = await t.http.post('/v1/projects').set(headers).send({ name: 'Wired job' });
    const projectId = project.body.id as string;
    const survey = `/v1/projects/${projectId}/survey`;
    const boms = `/v1/projects/${projectId}/boms`;

    await t.http.post(survey).set(headers).send({}).expect(201);

    const catalogTransformer = await t.http
      .post(`${survey}/transformers`)
      .set(headers)
      .send({ label: 'T1', accessoryId: transformerModel })
      .expect(201);
    const typedTransformer = await t.http
      .post(`${survey}/transformers`)
      .set(headers)
      .send({ label: 'Old one', capacityW: 200 })
      .expect(201);

    for (const [transformerId, gaugeAwg, distanceFt] of [
      [catalogTransformer.body.id, 12, 100],
      [catalogTransformer.body.id, 12, 80],
      [typedTransformer.body.id, 10, 60],
    ] as const) {
      await t.http
        .post(`${survey}/wire-runs`)
        .set(headers)
        .send({
          label: `Run ${distanceFt}`,
          transformerId,
          gaugeAwg,
          fixtures: [{ fixtureId, distanceFt }],
        })
        .expect(201);
    }

    const bom = await t.http.post(boms).set(headers).send({ name: 'Main' }).expect(201);

    await t.http
      .post(`${boms}/${bom.body.id}/lines`)
      .set(headers)
      .send({ fixtureId, quantity: 3 })
      .expect(201);

    const before = await t.http.get(`${boms}/${bom.body.id}`).set(headers).expect(200);

    expect(before.body.lines.some((l: Line) => l.accessory?.id === ruleWire)).toBe(true);

    const synced = await t.http.post(`${boms}/${bom.body.id}/sync-survey`).set(headers).expect(200);
    const lines = synced.body.lines as Line[];
    const survey12 = lines.find((l) => l.accessory?.id === wire12)!;

    // 180 ft of 12 AWG + 10% = 198 ft, one 250 ft spool.
    expect(survey12).toMatchObject({ quantity: 250, source: 'survey' });
    expect(survey12.explanation).toBe('180 ft on 2 runs + 10% slack, in 250 ft spools');
    expect(lines.find((l) => l.description === '10 AWG low-voltage cable')).toMatchObject({
      quantity: 66,
      source: 'survey',
      itemType: 'custom',
    });
    expect(lines.find((l) => l.accessory?.id === transformerModel)).toMatchObject({
      quantity: 1,
      source: 'survey',
    });
    expect(lines.find((l) => l.description === '200 W low-voltage transformer')).toBeTruthy();
    // Rule-based cable gives way to the survey; other bundle lines stay.
    expect(lines.some((l) => l.accessory?.id === ruleWire)).toBe(false);
    expect(lines.find((l) => l.accessory?.id === connector)).toMatchObject({ source: 'bundle' });

    // Syncing again replaces, never doubles.
    const again = await t.http.post(`${boms}/${bom.body.id}/sync-survey`).set(headers).expect(200);

    expect(again.body.lines.filter((l: Line) => l.source === 'survey')).toHaveLength(4);

    // A survey line changed by hand is the contractor's and survives the next sync.
    const line = again.body.lines.find((l: Line) => l.accessory?.id === wire12) as Line;

    await t.http
      .patch(`${boms}/${bom.body.id}/lines/${line.id}`)
      .set(headers)
      .send({ version: line.version, quantity: 500 })
      .expect(200);

    const resynced = await t.http
      .post(`${boms}/${bom.body.id}/sync-survey`)
      .set(headers)
      .expect(200);

    expect(
      resynced.body.lines
        .filter((l: Line) => l.accessory?.id === wire12)
        .map((l: Line) => l.source),
    ).toEqual(['manual', 'survey']);
  });

  it('needs a survey', async () => {
    const project = await t.http.post('/v1/projects').set(headers).send({ name: 'No survey' });
    const boms = `/v1/projects/${project.body.id}/boms`;
    const bom = await t.http.post(boms).set(headers).send({ name: 'Main' }).expect(201);
    const res = await t.http.post(`${boms}/${bom.body.id}/sync-survey`).set(headers).expect(404);

    expect(res.body.code).toBe('site_survey_not_found');
  });
});
