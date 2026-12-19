import { eq } from 'drizzle-orm';

import { newId } from '../src/common/ids.js';
import { outbox } from '../src/database/schema/index.js';
import {
  addMember,
  createCompany,
  createSceneWithPhoto,
  createTestApp,
  newUser,
  type TestApp,
} from './helpers.js';

describe('site surveys', () => {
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

  async function newProject(name = 'Survey job'): Promise<string> {
    const res = await t.http.post('/v1/projects').set(headers).send({ name }).expect(201);

    return res.body.id as string;
  }

  it('records a visit with areas and power sources, then completes it', async () => {
    const { projectId, photoId } = await createSceneWithPhoto(t, headers);
    const base = `/v1/projects/${projectId}/survey`;

    await t.http.get(base).set(headers).expect(404);

    const surveyId = newId();
    const created = await t.http
      .post(base)
      .set(headers)
      .send({ id: surveyId, visitDate: '2026-12-19', soilType: 'clay', hasIrrigation: true })
      .expect(201);

    expect(created.body).toMatchObject({
      id: surveyId,
      projectId,
      status: 'in_progress',
      soilType: 'clay',
      areas: [],
      powerSources: [],
    });

    // Offline replay with the same id answers with the survey; a second survey is refused.
    await t.http.post(base).set(headers).send({ id: surveyId }).expect(201);

    const second = await t.http.post(base).set(headers).send({}).expect(409);

    expect(second.body).toMatchObject({ code: 'survey_exists', surveyId });

    const walk = await t.http
      .post(`${base}/areas`)
      .set(headers)
      .send({
        name: 'Front walk',
        kind: 'walkway',
        lengthFt: 40,
        widthFt: 4,
        photoMediaId: photoId,
      })
      .expect(201);

    expect(walk.body).toMatchObject({ areaSqFt: 160, photoMediaId: photoId });
    await t.http
      .post(`${base}/areas`)
      .set(headers)
      .send({ name: 'Live oak', kind: 'tree', heightFt: 35 })
      .expect(201);
    await t.http.post(`${base}/areas`).set(headers).send({ name: 'Bad', kind: 'moat' }).expect(422);

    const outlet = await t.http
      .post(`${base}/power-sources`)
      .set(headers)
      .send({
        label: 'Garage outlet',
        kind: 'outlet',
        location: 'Left of the garage door',
        circuitAmps: 20,
        gfci: true,
        weatherproofCover: false,
      })
      .expect(201);

    expect(outlet.body).toMatchObject({ voltage: 120, gfci: true, circuitAmps: 20 });

    await t.http
      .patch(`${base}/areas/${walk.body.id}`)
      .set(headers)
      .send({ version: 1, widthFt: 5, name: null })
      .expect(200);
    await t.http
      .patch(`${base}/power-sources/${outlet.body.id}`)
      .set(headers)
      .send({ version: 1, weatherproofCover: true })
      .expect(200);
    await t.http
      .patch(`${base}/power-sources/${outlet.body.id}`)
      .set(headers)
      .send({ version: 1, gfci: false })
      .expect(409);

    const done = await t.http
      .patch(base)
      .set(headers)
      .send({ version: 1, status: 'completed', obstacles: 'Oak roots along the walk' })
      .expect(200);

    expect(done.body).toMatchObject({ status: 'completed', obstacles: 'Oak roots along the walk' });
    expect(done.body.completedAt).toBeTruthy();
    expect(done.body.areas).toHaveLength(2);
    expect(done.body.areas[0]).toMatchObject({ name: 'Front walk', widthFt: 5, areaSqFt: 200 });
    expect(done.body.powerSources[0]).toMatchObject({ weatherproofCover: true, version: 2 });

    const events = await t.db.system((tx) =>
      tx.select().from(outbox).where(eq(outbox.companyId, companyId)),
    );

    expect(
      events.some((e) => (e.payload as { type?: string }).type === 'site_survey.completed'),
    ).toBe(true);

    const history = await t.http
      .get(`/v1/audit-events?projectId=${projectId}`)
      .set(headers)
      .expect(200);
    const actions = history.body.items.map((e: { action: string }) => e.action);

    expect(actions).toEqual(
      expect.arrayContaining([
        'site_survey.created',
        'site_survey.area_added',
        'site_survey.area_updated',
        'site_survey.power_source_added',
        'site_survey.power_source_updated',
        'site_survey.completed',
      ]),
    );

    await t.http.delete(`${base}/areas/${walk.body.id}`).set(headers).expect(204);
    await t.http.delete(`${base}/power-sources/${outlet.body.id}`).set(headers).expect(204);

    const after = await t.http.get(base).set(headers).expect(200);

    expect(after.body.areas).toHaveLength(1);
    expect(after.body.powerSources).toHaveLength(0);
    expect(after.body.status).toBe('completed');
  });

  it("refuses a photo from another project and a survey on another company's project", async () => {
    const { photoId } = await createSceneWithPhoto(t, headers);
    const projectId = await newProject();
    const base = `/v1/projects/${projectId}/survey`;

    await t.http.post(base).set(headers).send({}).expect(201);
    await t.http
      .post(`${base}/areas`)
      .set(headers)
      .send({ name: 'Bed', kind: 'garden_bed', photoMediaId: photoId })
      .expect(404);

    const other = newUser();
    const otherCompany = await createCompany(t, other, 'Other Co');

    await t.http
      .get(base)
      .set({ ...other.auth, 'X-Company-Id': otherCompany })
      .expect(404);
  });

  it('lets installers read the survey but not change it', async () => {
    const projectId = await newProject();
    const base = `/v1/projects/${projectId}/survey`;
    const installer = newUser();

    await t.http.post(base).set(headers).send({}).expect(201);
    await addMember(t, companyId, installer, 'installer');

    const crew = { ...installer.auth, 'X-Company-Id': companyId };

    await t.http.get(base).set(crew).expect(200);
    await t.http.patch(base).set(crew).send({ version: 1, notes: 'x' }).expect(403);
  });

  it('deletes a survey with everything on it', async () => {
    const projectId = await newProject();
    const base = `/v1/projects/${projectId}/survey`;

    await t.http.post(base).set(headers).send({}).expect(201);
    await t.http.post(`${base}/areas`).set(headers).send({ name: 'Bed', kind: 'garden_bed' });
    await t.http.delete(base).set(headers).expect(204);
    await t.http.get(base).set(headers).expect(404);
    await t.http.post(base).set(headers).send({}).expect(201);
  });
});
