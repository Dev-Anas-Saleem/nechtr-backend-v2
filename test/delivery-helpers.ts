import { createCatalogFixture, userId, waitFor, type TestApp, type TestUser } from './helpers.js';
import { THREE_OPTIONS, type ProposalSetup } from './proposal-helpers.js';

// Responses are read loosely here; the DTOs describe them.
// oxlint-disable-next-line typescript/no-explicit-any
type Json = Record<string, any>;

export interface HandedOver {
  handoverId: string;
  installJobId: string;
  /** Plan fixture ids, in plan order: the oak up light, then the steps light. */
  oak: string;
  steps: string;
  /** Catalog fixtures: the up light has a 5 year warranty, the step light none on record. */
  upLightId: string;
  stepLightId: string;
}

/**
 * Takes a proposal company's project all the way to handed over: signs the proposal, draws a
 * plan with two lights, installs them with `installer` on the crew, aims the oak light at the
 * walkthrough and has the client sign off.
 */
export async function handOverProject(
  t: TestApp,
  s: ProposalSetup,
  installer: TestUser,
): Promise<HandedOver> {
  const installerHeaders = { ...installer.auth, 'X-Company-Id': s.companyId };
  const draft = await t.http
    .post(`/v1/projects/${s.projectId}/proposals`)
    .set(s.headers)
    .send(THREE_OPTIONS(s.bomId))
    .expect(201);
  const sent = await t.http
    .post(`/v1/proposals/${draft.body.id}/send`)
    .set(s.headers)
    .send({})
    .expect(201);

  await waitFor(async () => {
    const res = await t.http.get(`/v1/documents/${sent.body.document.id}`).set(s.headers);

    return res.body.status === 'ready' ? true : undefined;
  });
  await t.http
    .post(`/v1/public/links/${sent.body.link.url.split('/').pop()}/proposal/sign`)
    .send({ optionId: draft.body.options[0].id, signerName: 'Pat Johnson', agree: true })
    .expect(200);

  const upLightId = await createCatalogFixture(t, { name: 'Bronze up light', warrantyMonths: 60 });
  const stepLightId = await createCatalogFixture(t, { name: 'Step light' });

  await t.http
    .post(`/v1/projects/${s.projectId}/plan`)
    .set(s.headers)
    .send({ baseKind: 'blank', width: 120, height: 80 })
    .expect(201);

  for (const [fixtureId, label, x] of [
    [upLightId, 'Oak', 10],
    [stepLightId, 'Steps', 40],
  ] as const) {
    await t.http
      .post(`/v1/projects/${s.projectId}/plan/fixtures`)
      .set(s.headers)
      .send({ fixtureId, x, y: 10, label })
      .expect(201);
  }

  const plan = await t.http.get(`/v1/projects/${s.projectId}/plan`).set(s.headers).expect(200);
  const [oak, steps] = (plan.body.fixtures as Json[]).map((fixture) => fixture.id as string) as [
    string,
    string,
  ];
  const job = await t.http
    .post(`/v1/projects/${s.projectId}/install-jobs`)
    .set(s.headers)
    .send({ crewIds: [await userId(t, installer)] })
    .expect(201);
  const installJobId = job.body.id as string;

  for (const item of job.body.checklist as Json[]) {
    if (item.required) {
      await t.http
        .patch(`/v1/install-jobs/${installJobId}/checklist/${item.id}`)
        .set(installerHeaders)
        .send({ done: true })
        .expect(200);
    }
  }

  const current = await t.http.get(`/v1/install-jobs/${installJobId}`).set(s.headers).expect(200);

  await t.http
    .post(`/v1/install-jobs/${installJobId}/complete`)
    .set(installerHeaders)
    .send({ version: current.body.version })
    .expect(200);

  const handover = await t.http
    .post(`/v1/projects/${s.projectId}/handover`)
    .set(s.headers)
    .send({})
    .expect(201);

  await t.http
    .put(`/v1/handovers/${handover.body.id}/aiming/${oak}`)
    .set(installerHeaders)
    .send({ aimDeg: 45, brightnessPct: 80, lamp: 'MR16 4 W' })
    .expect(200);
  await t.http
    .post(`/v1/handovers/${handover.body.id}/sign`)
    .set(installerHeaders)
    .send({ signerName: 'Pat Johnson', agree: true, sendPack: false })
    .expect(200);

  return { handoverId: handover.body.id, installJobId, oak, steps, upLightId, stepLightId };
}
