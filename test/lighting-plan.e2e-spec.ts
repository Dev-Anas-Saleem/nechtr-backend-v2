import { PDFDocument } from 'pdf-lib';

import { newId } from '../src/common/ids.js';
import { accessories, fixtureBrands } from '../src/database/schema/index.js';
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

// Responses are read loosely here; the DTOs describe them.
// oxlint-disable-next-line typescript/no-explicit-any
type Json = Record<string, any>;

describe('top-down lighting plan', () => {
  let t: TestApp;
  let companyId: string;
  let headers: Record<string, string>;
  let transformerModelId: string;
  let pathLight: string;
  let spot: string;

  beforeAll(async () => {
    t = await createTestApp();
    const owner = newUser();

    companyId = await createCompany(t, owner);
    headers = { ...owner.auth, 'X-Company-Id': companyId };
    pathLight = await createCatalogFixture(t, { fixtureType: 'path', wattage: 3, minVoltage: 9 });
    spot = await createCatalogFixture(t, { wattage: 5, minVoltage: 10, maxVoltage: 15 });

    const brandId = newId();

    transformerModelId = newId();
    await t.db.system(async (tx) => {
      await tx.insert(fixtureBrands).values({ id: brandId, name: `Plan brand ${brandId}` });
      await tx.insert(accessories).values({
        id: transformerModelId,
        brandId,
        model: 'TR-300',
        name: '300 W transformer',
        kind: 'transformer',
        capacityW: 300,
        tapsV: [12, 13, 14, 15],
      });
    });
  });
  afterAll(() => t.close());

  /** A project with a survey, one transformer and one run with nothing on it yet. */
  async function surveyedProject(projectId?: string): Promise<{
    projectId: string;
    transformerId: string;
    wireRunId: string;
  }> {
    const id =
      projectId ??
      ((await t.http.post('/v1/projects').set(headers).send({ name: 'Planned' }).expect(201)).body
        .id as string);
    const survey = `/v1/projects/${id}/survey`;

    await t.http.post(survey).set(headers).send({}).expect(201);

    const transformer = await t.http
      .post(`${survey}/transformers`)
      .set(headers)
      .send({ label: 'T1 by the garage', accessoryId: transformerModelId })
      .expect(201);
    const run = await t.http
      .post(`${survey}/wire-runs`)
      .set(headers)
      .send({ label: 'Front walk', transformerId: transformer.body.id, tapV: 12 })
      .expect(201);

    return { projectId: id, transformerId: transformer.body.id, wireRunId: run.body.id };
  }

  it('starts a plan over a satellite image, sized by the image and scaled by a measured line', async () => {
    const { projectId, photoId } = await createSceneWithPhoto(t, headers);
    const base = `/v1/projects/${projectId}/plan`;

    await t.http
      .post(base)
      .set(headers)
      .send({ baseKind: 'satellite' })
      .expect(422)
      .expect((res) => expect(res.body.code).toBe('base_image_required'));

    const created = await t.http
      .post(base)
      .set(headers)
      .send({
        baseMediaId: photoId,
        scale: { a: { x: 100, y: 100 }, b: { x: 400, y: 500 }, distanceFt: 50 },
        northDeg: 15,
      })
      .expect(201);

    expect(created.body).toMatchObject({
      base: { kind: 'satellite', mediaId: photoId, width: 4000, height: 3000 },
      feetPerUnit: 0.1,
      northDeg: 15,
      version: 1,
    });
    expect(created.body.base).toMatchObject({ widthFt: 400, heightFt: 300 });
    expect(created.body.base.imageUrl).toEqual(expect.any(String));

    await t.http
      .post(base)
      .set(headers)
      .send({})
      .expect(409)
      .expect((res) => expect(res.body.code).toBe('plan_exists'));

    const blank = await t.http
      .patch(base)
      .set(headers)
      .send({ version: 1, baseKind: 'blank', baseMediaId: null, width: 120, height: 80 })
      .expect(200);

    expect(blank.body).toMatchObject({
      base: { kind: 'blank', mediaId: null, imageUrl: null, width: 120, height: 80 },
      version: 2,
    });
  });

  it('measures a drawn run, sends it to the survey, and shows voltages and zones', async () => {
    const { projectId, transformerId, wireRunId } = await surveyedProject();
    const base = `/v1/projects/${projectId}/plan`;

    await t.http.post(base).set(headers).send({ width: 200, height: 150 }).expect(201);

    let plan = (
      await t.http
        .post(`${base}/markers`)
        .set(headers)
        .send({ kind: 'transformer', transformerId, x: 0, y: 0 })
        .expect(201)
    ).body as Json;

    expect(plan.markers[0]).toMatchObject({ kind: 'transformer', label: 'T1 by the garage' });

    await t.http
      .post(`${base}/markers`)
      .set(headers)
      .send({ kind: 'transformer', transformerId, x: 5, y: 5 })
      .expect(409)
      .expect((res) => expect(res.body.code).toBe('transformer_already_placed'));

    plan = (
      await t.http
        .post(`${base}/zones`)
        .set(headers)
        .send({
          name: 'Front walk bed',
          color: '#F5B700',
          points: [
            { x: 20, y: -5 },
            { x: 70, y: -5 },
            { x: 70, y: 10 },
            { x: 20, y: 10 },
          ],
        })
        .expect(201)
    ).body as Json;

    const runResponse = await t.http
      .post(`${base}/runs`)
      .set(headers)
      .send({ wireRunId, path: [{ x: 60, y: 0 }] })
      .expect(201);

    const runId = (runResponse.body.runs as Json[])[0]!.id as string;
    const lights: string[] = [];

    for (const [i, x] of [30, 45, 60].entries()) {
      plan = (
        await t.http
          .post(`${base}/fixtures`)
          .set(headers)
          .send({ fixtureId: pathLight, x, y: 2, label: `Path ${i + 1}`, runId })
          .expect(201)
      ).body as Json;
      lights.push((plan.fixtures as Json[]).at(-1)!.id as string);
    }

    const run = (plan.runs as Json[])[0]!;

    expect(run).toMatchObject({
      wireRunId,
      label: 'Front walk',
      trunkFt: 60,
      cableFt: 66,
      surveyCableFt: 0,
      inSync: false,
    });
    expect(run.stops.map((s: Json) => [s.planFixtureId, s.distanceFt, s.legFt])).toEqual([
      [lights[0], 30, 2],
      [lights[1], 15, 2],
      [lights[2], 15, 2],
    ]);
    expect(plan.issues.map((issue: Json) => issue.code)).toEqual(['run_out_of_sync']);
    expect(plan.zones[0]).toMatchObject({ areaSqFt: 750, fixtureIds: lights, watts: 9 });
    expect(plan.fixtures[0]).toMatchObject({ runId, zoneId: plan.zones[0].id, electrical: null });

    const synced = await t.http.post(`${base}/sync-survey`).set(headers).send({}).expect(200);

    expect(synced.body).toMatchObject({ synced: [runId], skipped: [] });
    expect(synced.body.plan.runs[0]).toMatchObject({ inSync: true, surveyCableFt: 66 });
    expect(synced.body.plan.issues).toEqual([]);
    expect(synced.body.plan.fixtures[2].electrical).toMatchObject({
      status: 'ok',
      voltage: expect.any(Number),
    });

    const survey = await t.http.get(`/v1/projects/${projectId}/survey`).set(headers).expect(200);
    const surveyRun = (survey.body.wireRuns as Json[])[0]!;

    expect(surveyRun.cableFt).toBe(66);
    expect(surveyRun.fixtures.map((f: Json) => [f.planFixtureId, f.distanceFt, f.legFt])).toEqual([
      [lights[0], 30, 2],
      [lights[1], 15, 2],
      [lights[2], 15, 2],
    ]);

    // Moving a fixture puts the survey out of date until the next sync.
    const moved = await t.http
      .patch(`${base}/fixtures/${lights[2]}`)
      .set(headers)
      .send({ version: 1, x: 60, y: 20, riseFt: 4 })
      .expect(200);

    expect(moved.body.runs[0]).toMatchObject({ cableFt: 88, inSync: false });
    expect(moved.body.fixtures[2]).toMatchObject({ zoneId: null, electrical: null });

    await t.http
      .patch(`${base}/fixtures/${lights[2]}`)
      .set(headers)
      .send({ version: 1, x: 61 })
      .expect(409)
      .expect((res) => expect(res.body.code).toBe('version_conflict'));

    const history = await t.http
      .get(`/v1/audit-events?projectId=${projectId}&limit=50`)
      .set(headers)
      .expect(200);
    const actions = (history.body.items as Json[]).map((e) => e.action);

    expect(actions).toEqual(
      expect.arrayContaining([
        'lighting_plan.created',
        'lighting_plan.marker_added',
        'lighting_plan.run_added',
        'lighting_plan.fixture_added',
        'lighting_plan.synced_to_survey',
        'site_survey.wire_run_updated',
      ]),
    );
  });

  it('skips runs it cannot measure, and flags what is not on the plan', async () => {
    const { projectId, transformerId, wireRunId } = await surveyedProject();
    const base = `/v1/projects/${projectId}/plan`;

    await t.http.post(base).set(headers).send({}).expect(201);

    let plan = (await t.http.post(`${base}/runs`).set(headers).send({ wireRunId }).expect(201))
      .body as Json;
    const runId = plan.runs[0].id as string;

    plan = (
      await t.http
        .post(`${base}/fixtures`)
        .set(headers)
        .send({ fixtureId: spot, x: 10, y: 10 })
        .expect(201)
    ).body as Json;

    expect(plan.runs[0]).toMatchObject({ trunkFt: null, cableFt: null, transformerMarkerId: null });
    expect(plan.issues.map((issue: Json) => issue.code).sort()).toEqual([
      'fixture_not_wired',
      'run_transformer_not_placed',
      'transformer_not_placed',
    ]);

    const result = await t.http.post(`${base}/sync-survey`).set(headers).send({}).expect(200);

    expect(result.body).toMatchObject({
      synced: [],
      skipped: [{ runId, reason: 'transformer_not_placed' }],
    });

    await t.http
      .post(`${base}/markers`)
      .set(headers)
      .send({ kind: 'transformer', transformerId, x: 0, y: 0 })
      .expect(201);

    const empty = await t.http.post(`${base}/sync-survey`).set(headers).send({}).expect(200);

    expect(empty.body.skipped).toEqual([{ runId, reason: 'no_fixtures' }]);

    // Deleting the survey run takes it off the plan; the fixture stays.
    await t.http
      .delete(`/v1/projects/${projectId}/survey/wire-runs/${wireRunId}`)
      .set(headers)
      .expect(204);

    const after = await t.http.get(base).set(headers).expect(200);

    expect(after.body.runs).toEqual([]);
    expect(after.body.fixtures).toHaveLength(1);
  });

  it('links one plan fixture to its placements on photos', async () => {
    const { projectId, sceneId } = await createSceneWithPhoto(t, headers);
    const placements = `/v1/projects/${projectId}/scenes/${sceneId}/placements`;
    const first = await t.http
      .post(placements)
      .set(headers)
      .send({ fixtureId: spot, x: 0.2, y: 0.7 })
      .expect(201);
    const other = await t.http
      .post(placements)
      .set(headers)
      .send({ fixtureId: pathLight, x: 0.6, y: 0.8 })
      .expect(201);
    const base = `/v1/projects/${projectId}/plan`;

    await t.http.post(base).set(headers).send({}).expect(201);

    await t.http
      .post(`${base}/fixtures`)
      .set(headers)
      .send({ fixtureId: spot, x: 5, y: 5, placementIds: [other.body.id] })
      .expect(422)
      .expect((res) => expect(res.body.code).toBe('placement_fixture_mismatch'));

    const a = await t.http
      .post(`${base}/fixtures`)
      .set(headers)
      .send({ fixtureId: spot, x: 5, y: 5, placementIds: [first.body.id] })
      .expect(201);

    expect(a.body.fixtures[0].placementIds).toEqual([first.body.id]);

    // The placement moves to another plan fixture when linked there.
    const b = await t.http
      .post(`${base}/fixtures`)
      .set(headers)
      .send({ fixtureId: spot, x: 9, y: 9, placementIds: [first.body.id] })
      .expect(201);

    expect(b.body.fixtures.map((f: Json) => f.placementIds)).toEqual([[], [first.body.id]]);

    // Deleting the placement removes the link.
    await t.http.delete(`${placements}/${first.body.id}`).set(headers).expect(204);

    const after = await t.http.get(base).set(headers).expect(200);

    expect(after.body.fixtures[1].placementIds).toEqual([]);
  });

  it('lets installers read the plan, and only sales and up change it', async () => {
    const { projectId } = await surveyedProject();
    const base = `/v1/projects/${projectId}/plan`;

    await t.http.post(base).set(headers).send({}).expect(201);

    for (const role of ['installer', 'viewer'] as const) {
      const member = newUser();

      await addMember(t, companyId, member, role);

      const as = { ...member.auth, 'X-Company-Id': companyId };

      await t.http.get(base).set(as).expect(200);
      await t.http
        .post(`${base}/zones`)
        .set(as)
        .send({
          name: 'x',
          points: [
            { x: 0, y: 0 },
            { x: 1, y: 0 },
            { x: 1, y: 1 },
          ],
        })
        .expect(403);
    }
  });
});

describe('installer lighting plan PDF', () => {
  let t: TestApp;
  let headers: Record<string, string>;

  beforeAll(async () => {
    t = await createTestApp({ worker: true });
    const owner = newUser();
    const companyId = await createCompany(t, owner);

    headers = { ...owner.auth, 'X-Company-Id': companyId };
  });
  afterAll(() => t.close());

  it('renders the plan with its drawing and schedules in the worker', async () => {
    const { projectId, photoId } = await createSceneWithPhoto(t, headers);
    const spot = await createCatalogFixture(t, { wattage: 5 });
    const survey = `/v1/projects/${projectId}/survey`;
    const base = `/v1/projects/${projectId}/plan`;

    await t.http
      .post(`${base}/pdf`)
      .set(headers)
      .expect(404)
      .expect((res) => expect(res.body.code).toBe('lighting_plan_not_found'));

    await t.http.post(survey).set(headers).send({}).expect(201);

    const transformer = await t.http
      .post(`${survey}/transformers`)
      .set(headers)
      .send({ label: 'T1', capacityW: 150 })
      .expect(201);
    const wireRun = await t.http
      .post(`${survey}/wire-runs`)
      .set(headers)
      .send({ label: 'Oaks', transformerId: transformer.body.id, tapV: 12 })
      .expect(201);

    await t.http
      .post(base)
      .set(headers)
      .send({ baseKind: 'drawing', baseMediaId: photoId, feetPerUnit: 0.05, northDeg: 90 })
      .expect(201);
    await t.http
      .post(`${base}/markers`)
      .set(headers)
      .send({ kind: 'transformer', transformerId: transformer.body.id, x: 100, y: 100 })
      .expect(201);
    await t.http
      .post(`${base}/markers`)
      .set(headers)
      .send({ kind: 'note', x: 900, y: 400, label: 'Bore under the walk' })
      .expect(201);

    const drawn = await t.http
      .post(`${base}/runs`)
      .set(headers)
      .send({ wireRunId: wireRun.body.id, path: [{ x: 1500, y: 100 }] })
      .expect(201);

    await t.http
      .post(`${base}/fixtures`)
      .set(headers)
      .send({ fixtureId: spot, x: 1500, y: 300, label: 'Oak 1', runId: drawn.body.runs[0].id })
      .expect(201);
    await t.http.post(`${base}/sync-survey`).set(headers).send({}).expect(200);

    const requested = await t.http
      .post(`${base}/pdf`)
      .set(headers)
      .set('Idempotency-Key', 'plan-pdf-1')
      .expect(202);

    expect(requested.body.document).toMatchObject({
      kind: 'lighting_plan',
      title: 'Lighting plan: Job',
      status: 'pending',
    });

    const ready = await waitFor(async () => {
      const res = await t.http
        .get(`/v1/documents/${requested.body.document.id}`)
        .set(headers)
        .expect(200);

      return res.body.status === 'pending' ? undefined : (res.body as Json);
    });

    expect(ready).toMatchObject({ status: 'ready', error: null });

    const stored = t.storage.objects.get(new URL(ready.downloadUrl as string).pathname.slice(1));
    const pdf = await PDFDocument.load(stored!.body!);

    expect(pdf.getTitle()).toBe('Lighting plan: Job');
  });
});
