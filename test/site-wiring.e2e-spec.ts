import { newId } from '../src/common/ids.js';
import { accessories, fixtureBrands } from '../src/database/schema/index.js';
import {
  createCatalogFixture,
  createCompany,
  createTestApp,
  newUser,
  type TestApp,
} from './helpers.js';

describe('site survey wiring: transformers and wire runs', () => {
  let t: TestApp;
  let headers: Record<string, string>;
  let transformerModelId: string;
  let wireId: string;
  let pathLight: string;
  let spot: string;

  beforeAll(async () => {
    t = await createTestApp();
    const owner = newUser();
    const companyId = await createCompany(t, owner);

    headers = { ...owner.auth, 'X-Company-Id': companyId };
    pathLight = await createCatalogFixture(t, { fixtureType: 'path', wattage: 3, minVoltage: 9 });
    spot = await createCatalogFixture(t, { wattage: 5, minVoltage: 10, maxVoltage: 15 });

    const brandId = newId();

    transformerModelId = newId();
    wireId = newId();
    await t.db.system(async (tx) => {
      await tx.insert(fixtureBrands).values({ id: brandId, name: `Wiring brand ${brandId}` });
      await tx.insert(accessories).values([
        {
          id: transformerModelId,
          brandId,
          model: 'TR-300',
          name: '300 W transformer',
          kind: 'transformer',
          capacityW: 300,
          tapsV: [12, 13, 14, 15],
        },
        {
          id: wireId,
          brandId,
          model: 'W12-250',
          name: '12/2 cable',
          kind: 'wire',
          unit: 'ft',
          gaugeAwg: 12,
          packSize: 250,
        },
      ]);
    });
  });
  afterAll(() => t.close());

  async function newSurvey(): Promise<string> {
    const project = await t.http.post('/v1/projects').set(headers).send({ name: 'Wired' });
    const projectId = project.body.id as string;

    await t.http.post(`/v1/projects/${projectId}/survey`).set(headers).send({}).expect(201);

    return `/v1/projects/${projectId}/survey`;
  }

  it('adds a catalog transformer and a run with fixtures in order', async () => {
    const base = await newSurvey();
    const outlet = await t.http
      .post(`${base}/power-sources`)
      .set(headers)
      .send({ label: 'Garage outlet', kind: 'outlet' })
      .expect(201);
    const transformer = await t.http
      .post(`${base}/transformers`)
      .set(headers)
      .send({
        label: 'T1',
        accessoryId: transformerModelId,
        powerSourceId: outlet.body.id,
      })
      .expect(201);

    expect(transformer.body).toMatchObject({
      capacityW: 300,
      tapsV: [12, 13, 14, 15],
      accessoryName: expect.stringContaining('TR-300'),
      powerSourceId: outlet.body.id,
    });

    const run = await t.http
      .post(`${base}/wire-runs`)
      .set(headers)
      .send({
        label: 'Front walk',
        transformerId: transformer.body.id,
        gaugeAwg: 12,
        tapV: 13,
        fixtures: [
          { fixtureId: pathLight, distanceFt: 30 },
          { fixtureId: pathLight, distanceFt: 10, quantity: 2, legFt: 5 },
          { fixtureId: spot, distanceFt: 15, label: 'Oak uplight' },
        ],
      })
      .expect(201);

    expect(run.body).toMatchObject({
      gaugeAwg: 12,
      tapV: 13,
      cableFt: 65,
      totalWatts: 14,
    });
    expect(run.body.fixtures.map((f: { distanceFt: number }) => f.distanceFt)).toEqual([
      30, 10, 15,
    ]);

    const updated = await t.http
      .patch(`${base}/wire-runs/${run.body.id}`)
      .set(headers)
      .send({ version: 1, gaugeAwg: 10, fixtures: [{ fixtureId: spot, distanceFt: 80 }] })
      .expect(200);

    expect(updated.body).toMatchObject({ gaugeAwg: 10, cableFt: 80, totalWatts: 5, version: 2 });

    const survey = await t.http.get(base).set(headers).expect(200);

    expect(survey.body.transformers).toHaveLength(1);
    expect(survey.body.wireRuns).toHaveLength(1);
    expect(survey.body.wireRuns[0].fixtures).toHaveLength(1);

    // A transformer with runs on it can't go; its power source can, and it stays.
    await t.http.delete(`${base}/transformers/${transformer.body.id}`).set(headers).expect(409);
    await t.http.delete(`${base}/power-sources/${outlet.body.id}`).set(headers).expect(204);

    const after = await t.http.get(base).set(headers).expect(200);

    expect(after.body.transformers[0].powerSourceId).toBeNull();

    await t.http.delete(`${base}/wire-runs/${run.body.id}`).set(headers).expect(204);
    await t.http.delete(`${base}/transformers/${transformer.body.id}`).set(headers).expect(204);
  });

  it('checks taps, transformer models, capacity and fixtures', async () => {
    const base = await newSurvey();

    const noCapacity = await t.http
      .post(`${base}/transformers`)
      .set(headers)
      .send({ label: 'Mystery' })
      .expect(422);

    expect(noCapacity.body.code).toBe('capacity_required');

    const wire = await t.http
      .post(`${base}/transformers`)
      .set(headers)
      .send({ label: 'Wrong', accessoryId: wireId })
      .expect(422);

    expect(wire.body.code).toBe('not_a_transformer');

    const typed = await t.http
      .post(`${base}/transformers`)
      .set(headers)
      .send({ label: 'Old one', capacityW: 200, tapsV: [12, 14, 12] })
      .expect(201);

    expect(typed.body).toMatchObject({ accessoryId: null, capacityW: 200, tapsV: [12, 14] });

    const badTap = await t.http
      .post(`${base}/wire-runs`)
      .set(headers)
      .send({ label: 'Back', transformerId: typed.body.id, tapV: 15 })
      .expect(422);

    expect(badTap.body.code).toBe('tap_not_on_transformer');

    const badFixture = await t.http
      .post(`${base}/wire-runs`)
      .set(headers)
      .send({
        label: 'Back',
        transformerId: typed.body.id,
        fixtures: [{ fixtureId: newId(), distanceFt: 10 }],
      })
      .expect(422);

    expect(badFixture.body.code).toBe('fixture_unavailable');

    // Switching to a catalog model brings its capacity and taps.
    const switched = await t.http
      .patch(`${base}/transformers/${typed.body.id}`)
      .set(headers)
      .send({ version: 1, accessoryId: transformerModelId })
      .expect(200);

    expect(switched.body).toMatchObject({ capacityW: 300, tapsV: [12, 13, 14, 15] });
  });
});
