import { newId } from '../src/common/ids.js';
import { accessories, fixtureBrands } from '../src/database/schema/index.js';
import {
  addMember,
  createCatalogFixture,
  createCompany,
  createTestApp,
  newUser,
  type TestApp,
} from './helpers.js';

describe('electrical check (voltage drop)', () => {
  let t: TestApp;
  let headers: Record<string, string>;
  let companyId: string;
  let small: string;
  let big: string;
  let flood: string;

  beforeAll(async () => {
    t = await createTestApp();
    const owner = newUser();

    companyId = await createCompany(t, owner);
    headers = { ...owner.auth, 'X-Company-Id': companyId };
    flood = await createCatalogFixture(t, { fixtureType: 'flood', wattage: 20 });

    const brandId = newId();

    small = newId();
    big = newId();
    await t.db.system(async (tx) => {
      await tx.insert(fixtureBrands).values({ id: brandId, name: `Check brand ${brandId}` });
      await tx.insert(accessories).values([
        {
          id: small,
          brandId,
          model: `TR-75-${brandId.slice(-4)}`,
          name: '75 W transformer',
          kind: 'transformer',
          capacityW: 75,
          tapsV: [12, 13, 14, 15],
        },
        {
          id: big,
          brandId,
          model: `TR-90000-${brandId.slice(-4)}`,
          name: 'Too big to be beaten',
          kind: 'transformer',
          capacityW: 9000,
          tapsV: [12, 13, 14, 15],
        },
      ]);
    });
  });
  afterAll(() => t.close());

  async function surveyWithRun(distanceFt: number): Promise<{ base: string; runId: string }> {
    const project = await t.http.post('/v1/projects').set(headers).send({ name: 'Check job' });
    const base = `/v1/projects/${project.body.id}/survey`;

    await t.http.post(base).set(headers).send({}).expect(201);

    const transformer = await t.http
      .post(`${base}/transformers`)
      .set(headers)
      .send({ label: 'T1', accessoryId: small })
      .expect(201);
    const run = await t.http
      .post(`${base}/wire-runs`)
      .set(headers)
      .send({
        label: 'Back fence',
        transformerId: transformer.body.id,
        gaugeAwg: 12,
        tapV: 12,
        fixtures: [
          { fixtureId: flood, distanceFt, label: 'Fence wash 1' },
          { fixtureId: flood, distanceFt: 20, label: 'Fence wash 2' },
        ],
      })
      .expect(201);

    return { base, runId: run.body.id as string };
  }

  it('finds low voltage at the far fixtures and applies the fix', async () => {
    const { base, runId } = await surveyWithRun(120);
    const check = await t.http.get(`${base}/electrical-check`).set(headers).expect(200);

    expect(check.body.ok).toBe(false);
    expect(check.body.rules).toEqual({
      minFixtureVoltage: 10,
      maxFixtureVoltage: 15,
      maxLoadPercent: 80,
    });

    const run = check.body.runs[0];

    expect(run).toMatchObject({ runId, gaugeAwg: 12, tapV: 12, tapChosen: true, ok: false });
    expect(run.fixtures[1].voltage).toBeLessThan(run.fixtures[0].voltage);
    expect(run.fixtures[1].status).toBe('low');
    expect(run.suggestion).toMatchObject({ gaugeAwg: 12 });
    expect(run.suggestion.tapV).toBeGreaterThan(12);
    expect(check.body.issues.map((i: { code: string }) => i.code)).toContain('fixture_low_voltage');

    const applied = await t.http
      .post(`${base}/electrical-check/apply`)
      .set(headers)
      .send({})
      .expect(200);

    expect(applied.body.runs[0]).toMatchObject({ ok: true, tapV: run.suggestion.tapV });

    const survey = await t.http.get(base).set(headers).expect(200);

    expect(survey.body.wireRuns[0]).toMatchObject({ tapV: run.suggestion.tapV, version: 2 });
  });

  it('flags a transformer loaded past the limit and names a bigger catalog model', async () => {
    const { base } = await surveyWithRun(10);
    const check = await t.http.get(`${base}/electrical-check`).set(headers).expect(200);
    const transformer = check.body.transformers[0];

    // 40 W of fixtures plus wire losses on 75 W is over 50% but under 80%.
    expect(transformer.loadPercent).toBeGreaterThan(50);
    expect(transformer.ok).toBe(true);

    await t.http
      .patch('/v1/companies/current/settings')
      .set(headers)
      .send({ version: 0, transformerMaxLoadPercent: 50, minFixtureVoltage: 10.5 })
      .expect(200);

    const strict = await t.http.get(`${base}/electrical-check`).set(headers).expect(200);

    expect(strict.body.rules).toMatchObject({ maxLoadPercent: 50, minFixtureVoltage: 10.5 });
    expect(strict.body.transformers[0].ok).toBe(false);
    expect(strict.body.transformers[0].suggestedModel).not.toBeNull();
    expect(strict.body.transformers[0].suggestedModel.capacityW).toBeGreaterThanOrEqual(
      transformer.loadW / 0.5,
    );
    expect(strict.body.issues.map((i: { code: string }) => i.code)).toContain(
      'transformer_high_load',
    );

    await t.http
      .patch('/v1/companies/current/settings')
      .set(headers)
      .send({ version: 1, minFixtureVoltage: 16 })
      .expect(422);
  });

  it('lets installers see the check but not apply it', async () => {
    const { base } = await surveyWithRun(30);
    const installer = newUser();

    await addMember(t, companyId, installer, 'installer');

    const crew = { ...installer.auth, 'X-Company-Id': companyId };

    await t.http.get(`${base}/electrical-check`).set(crew).expect(200);
    await t.http.post(`${base}/electrical-check/apply`).set(crew).send({}).expect(403);
  });
});
