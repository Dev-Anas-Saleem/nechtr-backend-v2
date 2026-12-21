import { eq } from 'drizzle-orm';

import { installedAssets, serviceAgreements } from '../src/database/schema/index.js';
import { addDays, addMonths, todayIn } from '../src/modules/care/care-dates.js';
import { CareReminderScanner } from '../src/modules/care/care-reminders.js';
import { handOverProject, type HandedOver } from './delivery-helpers.js';
import {
  addMember,
  createTestApp,
  newUser,
  userId,
  waitFor,
  type TestApp,
  type TestUser,
} from './helpers.js';
import { setUpProposalCompany, type ProposalSetup } from './proposal-helpers.js';

// Responses are read loosely here; the DTOs describe them.
// oxlint-disable-next-line typescript/no-explicit-any
type Json = Record<string, any>;

describe('client care: asset register, warranties, service plans and visits', () => {
  let t: TestApp;
  let s: ProposalSetup;
  let installer: TestUser;
  let installerHeaders: Record<string, string>;
  let delivered: HandedOver;
  let today: string;
  let installedOn: string;
  let planId: string;
  let agreementId: string;
  let visitId: string;

  beforeAll(async () => {
    t = await createTestApp({ worker: true });
    s = await setUpProposalCompany(t);
    installer = newUser();
    await addMember(t, s.companyId, installer, 'installer');
    installerHeaders = { ...installer.auth, 'X-Company-Id': s.companyId };

    const settings = await t.http.get('/v1/companies/current/settings').set(s.headers).expect(200);

    await t.http
      .patch('/v1/companies/current/settings')
      .set(s.headers)
      .send({ version: settings.body.version, laborWarrantyMonths: 24, careReminderDays: 21 })
      .expect(200);
    today = todayIn(settings.body.timezone);
    delivered = await handOverProject(t, s, installer);
  });
  afterAll(() => t.close());

  const scanner = () => t.app.get(CareReminderScanner);

  it('records the installed lighting in the register when the client signs off', async () => {
    const assets = await waitFor(async () => {
      const res = await t.http.get(`/v1/projects/${s.projectId}/assets`).set(s.headers);

      return res.body.length === 2 ? (res.body as Json[]) : undefined;
    });
    const oak = assets.find((asset) => asset.label === 'Oak')!;
    const steps = assets.find((asset) => asset.label === 'Steps')!;

    installedOn = oak.installedOn;
    expect(installedOn).toBe(today);
    expect(oak).toMatchObject({
      kind: 'fixture',
      fixtureId: delivered.upLightId,
      status: 'active',
      settings: { aimDeg: 45, brightnessPct: 80, lamp: 'MR16 4 W' },
      // Five years from the catalog, two years of the company's own.
      productWarranty: { state: 'active', endsOn: addDays(addMonths(today, 60), -1) },
      laborWarranty: { state: 'active', endsOn: addDays(addMonths(today, 24), -1) },
    });
    expect(steps.productWarranty).toEqual({ state: 'none', endsOn: null, daysLeft: null });

    // Building again (as for jobs handed over before the register) adds nothing.
    const again = await t.http
      .post(`/v1/projects/${s.projectId}/assets/from-handover`)
      .set(s.headers)
      .expect(200);

    expect(again.body).toMatchObject({ added: 0, existing: 2 });

    // Installers keep the register; it carries no prices.
    const register = await t.http
      .get(`/v1/properties/${oak.propertyId}/assets`)
      .set(installerHeaders)
      .expect(200);

    expect(register.body).toHaveLength(2);
  });

  it('signs the client up to a service plan, drafts the invoice and moves the project on', async () => {
    const plan = await t.http
      .post('/v1/service-plans')
      .set(s.headers)
      .send({
        name: 'Care Plus',
        visitsPerYear: 2,
        priceCents: 29900,
        checklist: ['Clean lenses', 'Re-aim fixtures', 'Check timer'],
      })
      .expect(201);

    planId = plan.body.id;

    const agreement = await t.http
      .post(`/v1/projects/${s.projectId}/service-agreements`)
      .set(s.headers)
      .send({ planId })
      .expect(201);

    agreementId = agreement.body.id;
    expect(agreement.body).toMatchObject({
      planName: 'Care Plus',
      status: 'active',
      term: 1,
      startsOn: today,
      termEndsOn: addDays(addMonths(today, 12), -1),
      nextVisitDueOn: addMonths(today, 6),
      client: { name: 'Pat Johnson' },
    });

    const invoice = await t.http
      .get(`/v1/invoices/${agreement.body.invoiceId}`)
      .set(s.headers)
      .expect(200);

    expect(invoice.body).toMatchObject({ kind: 'other', status: 'draft', totalCents: 29900 });

    const project = await t.http.get(`/v1/projects/${s.projectId}`).set(s.headers).expect(200);

    expect(project.body.stage).toBe('in_service');

    await t.http
      .post(`/v1/projects/${s.projectId}/service-agreements`)
      .set(s.headers)
      .send({ planId })
      .expect(409)
      .expect((res) => expect(res.body.code).toBe('agreement_exists'));
    // Plans carry prices: not for installers.
    await t.http.get('/v1/service-agreements').set(installerHeaders).expect(403);

    const plans = await t.http.get('/v1/service-plans').set(s.headers).expect(200);

    expect(plans.body).toEqual([expect.objectContaining({ id: planId, activeAgreements: 1 })]);
    await t.http
      .delete(`/v1/service-plans/${planId}`)
      .set(s.headers)
      .expect(409)
      .expect((res) => expect(res.body.code).toBe('plan_in_use'));
  });

  it('opens the maintenance visit when it comes due and tells whoever sold the plan', async () => {
    const current = await t.http
      .get(`/v1/service-agreements/${agreementId}`)
      .set(s.headers)
      .expect(200);

    await t.http
      .patch(`/v1/service-agreements/${agreementId}`)
      .set(s.headers)
      .send({ version: current.body.version, nextVisitDueOn: addDays(today, 10) })
      .expect(200);

    // The scan covers every company; this database may hold others' plans too.
    const queued = await scanner().scan();

    expect(queued.visit_due).toBeGreaterThanOrEqual(1);

    const visit = await waitFor(async () => {
      const res = await t.http.get('/v1/service-visits').set(s.headers);

      return (res.body as Json[]).find((row) => row.agreementId === agreementId);
    });

    visitId = visit.id;
    expect(visit).toMatchObject({
      kind: 'maintenance',
      status: 'open',
      dueOn: addDays(today, 10),
      appointment: null,
      checklist: [
        { id: '1', title: 'Clean lenses', done: false },
        { id: '2', title: 'Re-aim fixtures', done: false },
        { id: '3', title: 'Check timer', done: false },
      ],
    });

    // The office hears about it (the owner sold the plan).
    const notified = await waitFor(async () => {
      const res = await t.http.get('/v1/notifications').set(s.headers);

      return (res.body.items as Json[]).find((n) => n.type === 'service_visit.due');
    });

    expect(notified.title).toContain('Maintenance visit due');

    // Once per due date, however often the worker looks.
    expect((await scanner().scan()).visit_due).toBe(0);
    await t.http
      .post(`/v1/service-agreements/${agreementId}/visits`)
      .set(s.headers)
      .send({})
      .expect(409)
      .expect((res) => expect(res.body.code).toBe('visit_already_open'));
  });

  it('books the visit for the crew, who log the work and replace a light', async () => {
    // Not booked yet, so not theirs.
    await t.http.get(`/v1/service-visits/${visitId}`).set(installerHeaders).expect(403);

    const booked = await t.http
      .post(`/v1/service-visits/${visitId}/schedule`)
      .set(s.headers)
      .send({
        startsAt: '2027-09-14T15:00:00Z',
        endsAt: '2027-09-14T17:00:00Z',
        assigneeIds: [await userId(t, installer)],
        notifyClient: false,
      })
      .expect(201);

    expect(booked.body.appointment).toMatchObject({ type: 'service_visit', status: 'scheduled' });

    const mine = await t.http.get('/v1/service-visits?mine=true').set(installerHeaders).expect(200);

    expect(mine.body.map((row: Json) => row.id)).toEqual([visitId]);

    const assets = (await t.http.get(`/v1/projects/${s.projectId}/assets`).set(s.headers)).body;
    const oak = (assets as Json[]).find((asset) => asset.label === 'Oak')!;
    const steps = (assets as Json[]).find((asset) => asset.label === 'Steps')!;

    await t.http
      .patch(`/v1/service-visits/${visitId}/checklist/1`)
      .set(installerHeaders)
      .send({ done: true })
      .expect(200);

    const itemId = crypto.randomUUID();

    for (let i = 0; i < 2; i++) {
      // Sent twice from an offline phone: logged once.
      await t.http
        .post(`/v1/service-visits/${visitId}/items`)
        .set(installerHeaders)
        .send({ id: itemId, assetId: oak.id, action: 'adjusted', notes: 'Re-aimed to 40°' })
        .expect(201);
    }

    const replacement = await t.http
      .post(`/v1/assets/${steps.id}/replace`)
      .set(installerHeaders)
      .send({ reason: 'Lens cracked, water inside', visitId })
      .expect(201);

    expect(replacement.body).toMatchObject({
      label: 'Steps',
      status: 'active',
      installedOn: today,
      laborWarranty: { endsOn: addDays(addMonths(today, 24), -1) },
    });

    const claim = await t.http
      .post(`/v1/assets/${oak.id}/warranty-claims`)
      .set(installerHeaders)
      .send({ cover: 'product', issue: 'Flickers at full brightness', visitId })
      .expect(201);

    expect(claim.body).toMatchObject({ status: 'open', inWarranty: true, visitId });

    const visit = await t.http.get(`/v1/service-visits/${visitId}`).set(s.headers).expect(200);

    expect(visit.body.items).toEqual([
      expect.objectContaining({ assetId: oak.id, action: 'adjusted' }),
      expect.objectContaining({ assetId: steps.id, action: 'replaced' }),
    ]);

    const old = await t.http.get(`/v1/assets/${steps.id}`).set(s.headers).expect(200);

    expect(old.body).toMatchObject({
      status: 'replaced',
      replacedById: replacement.body.id,
      history: [expect.objectContaining({ action: 'replaced', visitId })],
    });
  });

  it('completes the visit, sends the client the report and moves the next visit on', async () => {
    const current = await t.http.get(`/v1/service-visits/${visitId}`).set(s.headers).expect(200);
    const done = await t.http
      .post(`/v1/service-visits/${visitId}/complete`)
      .set(installerHeaders)
      .send({ version: current.body.version, summary: 'All lights cleaned; one replaced.' })
      .expect(200);

    expect(done.body).toMatchObject({ status: 'completed', documentId: expect.any(String) });
    expect(done.body.appointment.status).toBe('completed');

    const report = await waitFor(async () => {
      const res = await t.http.get(`/v1/documents/${done.body.documentId}`).set(s.headers);

      return res.body.status === 'ready' ? res.body : undefined;
    });

    expect(report.kind).toBe('service_report');

    const email = await waitFor(async () =>
      t.email.sent.find((m) => m.subject.includes('service visit report')),
    );

    expect(email.to).toBe('pat@example.com');

    // Due in 10 days, done today: the cadence holds, six months on from the due date.
    const agreement = await t.http
      .get(`/v1/service-agreements/${agreementId}`)
      .set(s.headers)
      .expect(200);

    expect(agreement.body.nextVisitDueOn).toBe(addMonths(addDays(today, 10), 6));

    await t.http
      .post(`/v1/service-visits/${visitId}/items`)
      .set(installerHeaders)
      .send({ action: 'checked' })
      .expect(409)
      .expect((res) => expect(res.body.code).toBe('visit_closed'));
  });

  it('takes a warranty claim through to a replacement in the register', async () => {
    const claims = await t.http.get('/v1/warranty-claims?status=open').set(s.headers).expect(200);
    const claim = claims.body[0] as Json;

    // Deciding claims is for the office, not the crew.
    await t.http
      .post(`/v1/warranty-claims/${claim.id}/submit`)
      .set(installerHeaders)
      .send({})
      .expect(403);
    await t.http
      .post(`/v1/warranty-claims/${claim.id}/submit`)
      .set(s.headers)
      .send({ manufacturerRef: 'RMA-88213' })
      .expect(200);
    await t.http
      .post(`/v1/warranty-claims/${claim.id}/decide`)
      .set(s.headers)
      .send({ approved: true })
      .expect(200);
    await t.http
      .post(`/v1/warranty-claims/${claim.id}/resolve`)
      .set(s.headers)
      .send({ resolution: 'replaced' })
      .expect(422)
      .expect((res) => expect(res.body.code).toBe('replacement_required'));

    const resolved = await t.http
      .post(`/v1/warranty-claims/${claim.id}/resolve`)
      .set(s.headers)
      .send({ resolution: 'replaced', replacement: { serialNumber: 'SN-2' } })
      .expect(200);

    expect(resolved.body).toMatchObject({
      status: 'resolved',
      resolution: 'replaced',
      manufacturerRef: 'RMA-88213',
      replacementAssetId: expect.any(String),
    });

    const fresh = await t.http
      .get(`/v1/assets/${resolved.body.replacementAssetId}`)
      .set(s.headers)
      .expect(200);

    expect(fresh.body).toMatchObject({
      label: 'Oak',
      serialNumber: 'SN-2',
      fixtureId: delivered.upLightId,
      settings: { aimDeg: 45 },
      productWarranty: { endsOn: addDays(addMonths(today, 60), -1) },
    });
  });

  it('renews a term that ends, then lets it expire once auto-renew is off', async () => {
    const before = (
      await t.http.get(`/v1/service-agreements/${agreementId}`).set(s.headers).expect(200)
    ).body as Json;

    await endTermOn(addDays(today, -2));
    expect((await scanner().scan()).term_ended).toBeGreaterThanOrEqual(1);

    const renewed = await waitFor(async () => {
      const res = await t.http.get(`/v1/service-agreements/${agreementId}`).set(s.headers);

      return res.body.term === 2 ? res.body : undefined;
    });

    expect(renewed).toMatchObject({ status: 'active', termStartsOn: addDays(today, -1) });
    expect(renewed.invoiceId).not.toBe(before.invoiceId);

    await t.http
      .patch(`/v1/service-agreements/${agreementId}`)
      .set(s.headers)
      .send({ version: renewed.version, autoRenew: false })
      .expect(200);
    await endTermOn(addDays(today, -1));
    expect((await scanner().scan()).term_ended).toBeGreaterThanOrEqual(1);

    const expired = await waitFor(async () => {
      const res = await t.http.get(`/v1/service-agreements/${agreementId}`).set(s.headers);

      return res.body.status === 'expired' ? res.body : undefined;
    });

    expect(expired.endReason).toBe('The term ended without renewal');
  });

  it('lists warranties ending at properties without a plan and tells the office', async () => {
    const ending = addDays(today, 7);

    await t.db.system((tx) =>
      tx
        .update(installedAssets)
        .set({ laborWarrantyEndsOn: ending })
        .where(eq(installedAssets.projectId, s.projectId)),
    );

    const list = await t.http
      .get('/v1/warranties/expiring?withinDays=30')
      .set(s.headers)
      .expect(200);

    expect(list.body.length).toBeGreaterThanOrEqual(1);
    expect(list.body[0]).toMatchObject({
      laborWarranty: { state: 'ending_soon', endsOn: ending, daysLeft: 7 },
      clientName: 'Pat Johnson',
      onServicePlan: false,
    });
    expect((await scanner().scan()).warranty_ending).toBeGreaterThanOrEqual(1);

    const notified = await waitFor(async () => {
      const res = await t.http.get('/v1/notifications').set(s.headers);

      return (res.body.items as Json[]).find((n) => n.type === 'warranty.ending');
    });

    expect(notified.body).toContain('without a service plan');
  });

  async function endTermOn(endsOn: string): Promise<void> {
    await t.db.system((tx) =>
      tx
        .update(serviceAgreements)
        .set({ termStartsOn: addMonths(endsOn, -12), termEndsOn: endsOn })
        .where(eq(serviceAgreements.id, agreementId)),
    );
  }
});
