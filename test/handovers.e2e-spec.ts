import { and, eq } from 'drizzle-orm';

import { auditEvents, invoices } from '../src/database/schema/index.js';
import {
  addMember,
  createCatalogFixture,
  createTestApp,
  newUser,
  userId,
  waitFor,
  type TestApp,
  type TestUser,
} from './helpers.js';
import { setUpProposalCompany, THREE_OPTIONS, type ProposalSetup } from './proposal-helpers.js';

// Responses are read loosely here; the DTOs describe them.
// oxlint-disable-next-line typescript/no-explicit-any
type Json = Record<string, any>;

const TINY_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

describe('night walkthrough and handover', () => {
  let t: TestApp;
  let s: ProposalSetup;
  let installer: TestUser;
  let installerHeaders: Record<string, string>;
  let jobId: string;
  let handoverId: string;
  let oak: string;
  let steps: string;

  beforeAll(async () => {
    t = await createTestApp({ worker: true });
    s = await setUpProposalCompany(t);
    installer = newUser();
    await addMember(t, s.companyId, installer, 'installer');
    installerHeaders = { ...installer.auth, 'X-Company-Id': s.companyId };
    await signProposal();
    const settings = await t.http.get('/v1/companies/current/settings').set(s.headers).expect(200);

    await t.http
      .patch('/v1/companies/current/settings')
      .set(s.headers)
      .send({
        version: settings.body.version,
        warrantyTerms: 'Fixtures: lifetime. Labor: 2 years.',
      })
      .expect(200);

    // The plan the crew installed: two lights.
    const fixtureId = await createCatalogFixture(t, { name: 'Bronze up light' });

    await t.http
      .post(`/v1/projects/${s.projectId}/plan`)
      .set(s.headers)
      .send({ baseKind: 'blank', width: 120, height: 80 })
      .expect(201);

    for (const [label, x] of [
      ['Oak', 10],
      ['Steps', 40],
    ] as const) {
      await t.http
        .post(`/v1/projects/${s.projectId}/plan/fixtures`)
        .set(s.headers)
        .send({ fixtureId, x, y: 10, label })
        .expect(201);
    }

    const plan = await t.http.get(`/v1/projects/${s.projectId}/plan`).set(s.headers).expect(200);

    [oak, steps] = (plan.body.fixtures as Json[]).map((fixture) => fixture.id as string) as [
      string,
      string,
    ];

    const job = await t.http
      .post(`/v1/projects/${s.projectId}/install-jobs`)
      .set(s.headers)
      .send({ crewIds: [await userId(t, installer)] })
      .expect(201);

    jobId = job.body.id;
  });
  afterAll(() => t.close());

  async function signProposal(): Promise<void> {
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
  }

  async function completeInstall(): Promise<void> {
    const job = (await t.http.get(`/v1/install-jobs/${jobId}`).set(s.headers).expect(200))
      .body as Json;

    for (const item of job.checklist as Json[]) {
      if (item.required) {
        await t.http
          .patch(`/v1/install-jobs/${jobId}/checklist/${item.id}`)
          .set(installerHeaders)
          .send({ done: true })
          .expect(200);
      }
    }

    const photo = await t.http
      .post(`/v1/install-jobs/${jobId}/photos`)
      .set(installerHeaders)
      .send({ phase: 'night', caption: 'Oak at night', contentType: 'image/png', byteSize: 70 })
      .expect(201);

    await t.storage.put(
      new URL(photo.body.upload.url).pathname.slice(1),
      Buffer.from(TINY_PNG_BASE64, 'base64'),
      'image/png',
    );
    await t.http
      .post(`/v1/install-jobs/${jobId}/photos/${photo.body.photo.id}/complete`)
      .set(installerHeaders)
      .expect(200);

    const current = (await t.http.get(`/v1/install-jobs/${jobId}`).set(s.headers).expect(200))
      .body as Json;

    await t.http
      .post(`/v1/install-jobs/${jobId}/complete`)
      .set(installerHeaders)
      .send({ version: current.version })
      .expect(200);
  }

  it('starts the handover from the install job and books the night walkthrough', async () => {
    const created = await t.http
      .post(`/v1/projects/${s.projectId}/handover`)
      .set(s.headers)
      .send({ controls: [{ name: 'Transformer 1 timer', setting: 'Dusk to 11 PM' }] })
      .expect(201);

    handoverId = created.body.id;
    expect(created.body).toMatchObject({
      installJobId: jobId,
      status: 'open',
      controls: [{ name: 'Transformer 1 timer', setting: 'Dusk to 11 PM' }],
      signoff: null,
      documentId: null,
    });
    expect(created.body.fixtures).toEqual([
      expect.objectContaining({ planFixtureId: oak, label: 'Oak', aiming: null }),
      expect.objectContaining({ planFixtureId: steps, label: 'Steps', aiming: null }),
    ]);
    expect(created.body.consentText).toContain('accept the work as installed');

    await t.http
      .post(`/v1/projects/${s.projectId}/handover`)
      .set(s.headers)
      .send({})
      .expect(409)
      .expect((res) => expect(res.body.code).toBe('handover_exists'));

    const booked = await t.http
      .post(`/v1/handovers/${handoverId}/walkthrough`)
      .set(s.headers)
      .send({
        startsAt: '2027-03-05T01:30:00Z',
        endsAt: '2027-03-05T02:30:00Z',
        notifyClient: false,
      })
      .expect(201);

    expect(booked.body.walkthroughs).toEqual([
      expect.objectContaining({
        type: 'walkthrough',
        title: 'Night walkthrough: Johnson residence',
        assigneeIds: [await userId(t, installer)],
      }),
    ]);

    // An installer sees the handovers of jobs they crewed.
    await t.http.get(`/v1/projects/${s.projectId}/handover`).set(installerHeaders).expect(200);
  });

  it('logs the aiming of each fixture and writes the direction to the plan', async () => {
    await t.http
      .put(`/v1/handovers/${handoverId}/aiming/${oak}`)
      .set(installerHeaders)
      .send({ aimDeg: 30, beamDeg: 36, brightnessPct: 80, lamp: 'MR16 LED 4 W', colorTempK: 2700 })
      .expect(200);

    const again = await t.http
      .put(`/v1/handovers/${handoverId}/aiming/${oak}`)
      .set(installerHeaders)
      .send({ brightnessPct: 60, notes: 'Dimmed: glare on the window' })
      .expect(200);

    expect(again.body.fixtures[0].aiming).toMatchObject({
      aimDeg: 30,
      beamDeg: 36,
      brightnessPct: 60,
      lamp: 'MR16 LED 4 W',
      notes: 'Dimmed: glare on the window',
    });

    const plan = await t.http.get(`/v1/projects/${s.projectId}/plan`).set(s.headers).expect(200);

    expect((plan.body.fixtures as Json[]).find((f) => f.id === oak)).toMatchObject({ aimDeg: 30 });

    await t.http
      .put(`/v1/handovers/${handoverId}/aiming/${s.projectId}`)
      .set(installerHeaders)
      .send({ aimDeg: 10 })
      .expect(404)
      .expect((res) => expect(res.body.code).toBe('plan_fixture_not_found'));
    await t.http
      .put(`/v1/handovers/${handoverId}/aiming/${steps}`)
      .set(installerHeaders)
      .send({ brightnessPct: 0 })
      .expect(422);
  });

  it('holds the sign-off until the install is complete and punch items are closed or accepted', async () => {
    const sign = { signerName: 'Pat Johnson', agree: true };

    await t.http
      .post(`/v1/handovers/${handoverId}/sign`)
      .set(installerHeaders)
      .send(sign)
      .expect(409)
      .expect((res) => expect(res.body.code).toBe('install_not_completed'));

    await completeInstall();

    const withItems = await t.http
      .post(`/v1/handovers/${handoverId}/punch-items`)
      .set(installerHeaders)
      .send({ title: 'Replace the cracked lens on the steps light' })
      .expect(201);
    const lens = withItems.body.punchItems[0].id as string;

    await t.http
      .post(`/v1/handovers/${handoverId}/punch-items`)
      .set(installerHeaders)
      .send({ title: 'Trim the boxwood off the path light' })
      .expect(201);
    await t.http
      .patch(`/v1/handovers/${handoverId}/punch-items/${lens}`)
      .set(installerHeaders)
      .send({ done: true })
      .expect(200);

    const open = await t.http
      .post(`/v1/handovers/${handoverId}/sign`)
      .set(installerHeaders)
      .send(sign)
      .expect(409);

    expect(open.body.code).toBe('punch_items_open');
    expect(open.body.itemIds).toHaveLength(1);

    await t.http
      .post(`/v1/handovers/${handoverId}/sign`)
      .set(installerHeaders)
      .send({ ...sign, agree: false, acceptOpenItems: true })
      .expect(422)
      .expect((res) => expect(res.body.code).toBe('consent_required'));
  });

  it("records the client's sign-off, makes and sends the pack, and drafts the final invoice", async () => {
    const signed = await t.http
      .post(`/v1/handovers/${handoverId}/sign`)
      .set(installerHeaders)
      .send({
        signerName: 'Pat Johnson',
        signerEmail: 'pat.home@example.com',
        signatureImage: `data:image/png;base64,${TINY_PNG_BASE64}`,
        agree: true,
        acceptOpenItems: true,
      })
      .expect(200);

    expect(signed.body).toMatchObject({
      status: 'completed',
      signoff: { signerName: 'Pat Johnson', method: 'drawn', openPunchItems: 1 },
    });
    expect(signed.body.signoff.summarySha256).toMatch(/^[0-9a-f]{64}$/);
    expect(signed.body.documentId).toEqual(expect.any(String));

    const project = await t.http.get(`/v1/projects/${s.projectId}`).set(s.headers).expect(200);

    expect(project.body.stage).toBe('handed_over');

    const pack = await waitFor(async () => {
      const res = await t.http.get(`/v1/documents/${signed.body.documentId}`).set(s.headers);

      return res.body.status === 'ready' ? res.body : undefined;
    });

    // The pack's pages, then the as-built plan's.
    expect(pack.kind).toBe('handover_pack');
    expect(pack.pageCount).toBeGreaterThanOrEqual(3);

    const email = await waitFor(async () =>
      t.email.sent.find(
        (m) => m.to === 'pat.home@example.com' && m.subject.includes('handover pack'),
      ),
    );

    const token = /\/v1\/public\/links\/(\S+)/.exec(email.text)![1]!;
    const opened = await t.http.get(`/v1/public/links/${token}`).expect(200);

    expect(opened.body.document).toMatchObject({ title: 'Handover pack: Johnson residence' });

    const sent = await waitFor(async () => {
      const res = await t.http.get(`/v1/handovers/${handoverId}`).set(s.headers);

      return res.body.packSentAt ? res.body : undefined;
    });

    expect(sent.packSentAt).toEqual(expect.any(String));

    const final = await waitFor(async () => {
      const [row] = await t.db.system((tx) =>
        tx
          .select()
          .from(invoices)
          .where(and(eq(invoices.projectId, s.projectId), eq(invoices.kind, 'final'))),
      );

      return row;
    });

    expect(final).toMatchObject({ status: 'draft' });
    expect(final.totalCents).toBeGreaterThan(0);

    const audit = await t.db.system((tx) =>
      tx
        .select({ action: auditEvents.action })
        .from(auditEvents)
        .where(and(eq(auditEvents.companyId, s.companyId), eq(auditEvents.targetId, handoverId))),
    );

    expect(audit.map((row) => row.action)).toEqual(
      expect.arrayContaining([
        'handover.created',
        'handover.fixture_aimed',
        'handover.punch_item_added',
        'handover.signed',
        'handover.pack_sent',
      ]),
    );
  });

  it('keeps the walkthrough closed after sign-off, except ticking off follow-ups', async () => {
    const current = (await t.http.get(`/v1/handovers/${handoverId}`).set(s.headers).expect(200))
      .body as Json;
    const followUp = (current.punchItems as Json[]).find((item) => item.status === 'open')!;

    await t.http
      .post(`/v1/handovers/${handoverId}/punch-items`)
      .set(installerHeaders)
      .send({ title: 'Too late' })
      .expect(409)
      .expect((res) => expect(res.body.code).toBe('handover_completed'));
    await t.http
      .put(`/v1/handovers/${handoverId}/aiming/${steps}`)
      .set(installerHeaders)
      .send({ aimDeg: 90 })
      .expect(409);

    const fixed = await t.http
      .patch(`/v1/handovers/${handoverId}/punch-items/${followUp.id}`)
      .set(installerHeaders)
      .send({ done: true })
      .expect(200);

    expect(fixed.body.punchItems.every((item: Json) => item.status === 'done')).toBe(true);
  });

  it('keeps installers off handovers of jobs they did not crew', async () => {
    const other = newUser();

    await addMember(t, s.companyId, other, 'installer');
    await t.http
      .get(`/v1/handovers/${handoverId}`)
      .set({ ...other.auth, 'X-Company-Id': s.companyId })
      .expect(403)
      .expect((res) => expect(res.body.code).toBe('not_on_crew'));
    await t.http
      .post(`/v1/projects/${s.projectId}/handover`)
      .set(installerHeaders)
      .send({})
      .expect(403);
  });
});
