import { createCatalogFixture, createTestApp, waitFor, type TestApp } from './helpers.js';
import { setUpProposalCompany, THREE_OPTIONS, type ProposalSetup } from './proposal-helpers.js';

describe('sending proposals', () => {
  let t: TestApp;
  let s: ProposalSetup;

  beforeAll(async () => {
    t = await createTestApp({ worker: true });
    s = await setUpProposalCompany(t);
  });
  afterAll(() => t.close());

  async function draft(body: object = THREE_OPTIONS(s.bomId)): Promise<string> {
    const res = await t.http
      .post(`/v1/projects/${s.projectId}/proposals`)
      .set(s.headers)
      .send(body)
      .expect(201);

    return res.body.id;
  }

  it('freezes the proposal, makes its PDF, emails a link to sign, and moves the project', async () => {
    const id = await draft();
    const sent = await t.http
      .post(`/v1/proposals/${id}/send`)
      .set(s.headers)
      .send({ note: 'Great meeting you tonight!' })
      .expect(201);

    expect(sent.body.proposal).toMatchObject({ status: 'sent', currency: 'USD' });
    expect(sent.body.proposal.sentAt).toEqual(expect.any(String));
    expect(new Date(sent.body.proposal.validUntil).getTime()).toBeGreaterThan(
      Date.now() + 13 * 86_400_000,
    );
    expect(sent.body.link.proposalId).toBe(id);
    expect(sent.body.message).toMatchObject({ channel: 'email', recipient: 'pat@example.com' });
    expect(sent.body.document).toMatchObject({ kind: 'proposal', status: 'pending' });

    const email = await waitFor(async () =>
      t.email.sent.find((message) => message.text.includes(sent.body.link.url)),
    );

    expect(email.subject).toContain('ready to sign');
    expect(email.text).toContain('Great meeting you tonight!');

    const document = await waitFor(async () => {
      const res = await t.http.get(`/v1/documents/${sent.body.document.id}`).set(s.headers);

      return res.body.status === 'ready' ? res.body : undefined;
    });

    expect(document.title).toMatch(/^Proposal \d+: Lighting proposal: Johnson residence$/);

    const pdf = t.storage.objects.get(`companies/${s.companyId}/documents/${document.id}.pdf`);

    expect(Buffer.from(pdf!.body!).subarray(0, 5).toString()).toBe('%PDF-');

    const project = await t.http.get(`/v1/projects/${s.projectId}`).set(s.headers).expect(200);

    expect(project.body.stage).toBe('proposed');

    // Frozen: a later change to the company's rates does not move a sent price.
    const before = sent.body.proposal.options[0].price.totalCents;
    const settings = await t.http.get('/v1/companies/current/settings').set(s.headers);

    await t.http
      .patch('/v1/companies/current/settings')
      .set(s.headers)
      .send({ version: settings.body.version, markupPercent: 80 })
      .expect(200);

    const after = await t.http.get(`/v1/proposals/${id}`).set(s.headers).expect(200);

    expect(after.body.options[0].price.totalCents).toBe(before);
    expect(after.body.options[0].items[0]).toMatchObject({ quantity: 10 });

    await t.http
      .patch('/v1/companies/current/settings')
      .set(s.headers)
      .send({ version: settings.body.version + 1, markupPercent: 35 })
      .expect(200);

    const locked = await t.http
      .patch(`/v1/proposals/${id}`)
      .set(s.headers)
      .send({ version: after.body.version, title: 'Changed' })
      .expect(409);

    expect(locked.body.code).toBe('proposal_not_draft');
  });

  it('sends again with a new link, and shows the homeowner the proposal link', async () => {
    const id = await draft();

    await t.http.post(`/v1/proposals/${id}/send`).set(s.headers).send({}).expect(201);

    const again = await t.http
      .post(`/v1/proposals/${id}/send`)
      .set(s.headers)
      .send({ channel: 'link' })
      .expect(201);

    expect(again.body.message).toBeNull();

    const links = await t.http.get(`/v1/proposals/${id}/links`).set(s.headers).expect(200);

    expect(links.body).toHaveLength(2);

    const token = again.body.link.url.split('/').pop();
    const opened = await t.http
      .get(`/v1/public/links/${token}`)
      .set('Accept', 'application/json')
      .expect(200);

    expect(opened.body).toMatchObject({
      purpose: 'proposal',
      company: { name: 'Glow Landscape Lighting' },
      clientName: 'Pat Johnson',
    });
  });

  it('refuses to send a proposal that would quote a wrong price', async () => {
    const empty = await draft({});
    const none = await t.http.post(`/v1/proposals/${empty}/send`).set(s.headers).send({});

    expect(none.status).toBe(422);
    expect(none.body.code).toBe('proposal_has_no_options');

    const free = await draft({ options: [{ name: 'Nothing' }] });
    const zero = await t.http.post(`/v1/proposals/${free}/send`).set(s.headers).send({});

    expect(zero.status).toBe(422);
    expect(zero.body.code).toBe('option_unpriced');

    // A fixture no supplier sells: quoting it would leave its cost out.
    const orphanId = await createCatalogFixture(t, { name: 'Copper well light' });
    const bom = await t.http
      .post(`/v1/projects/${s.projectId}/boms`)
      .set(s.headers)
      .send({ name: 'Unpriced', fromDesign: false })
      .expect(201);

    await t.http
      .post(`/v1/projects/${s.projectId}/boms/${bom.body.id}/lines`)
      .set(s.headers)
      .send({ fixtureId: orphanId, quantity: 2 })
      .expect(201);

    const partly = await draft({ options: [{ name: 'Wells', bomId: bom.body.id, laborHours: 2 }] });
    const missing = await t.http.post(`/v1/proposals/${partly}/send`).set(s.headers).send({});

    expect(missing.status).toBe(422);
    expect(missing.body.code).toBe('option_has_unpriced_lines');

    // Typing in the material cost fixes it.
    const proposal = await t.http.get(`/v1/proposals/${partly}`).set(s.headers).expect(200);

    expect(proposal.body.options[0]).toMatchObject({ materialCostSource: 'bom' });
    expect(proposal.body.options[0].unpricedLines).toBeGreaterThan(0);
    await t.http
      .patch(`/v1/proposals/${partly}/options/${proposal.body.options[0].id}`)
      .set(s.headers)
      .send({ version: proposal.body.options[0].version, materialCostCents: 30_000 })
      .expect(200);
    await t.http.post(`/v1/proposals/${partly}/send`).set(s.headers).send({}).expect(201);
  });

  it('withdraws a sent proposal and turns its links off, or revises it into a new draft', async () => {
    const id = await draft();
    const sent = await t.http.post(`/v1/proposals/${id}/send`).set(s.headers).send({}).expect(201);
    const token = sent.body.link.url.split('/').pop();

    const revised = await t.http.post(`/v1/proposals/${id}/revise`).set(s.headers).expect(201);

    expect(revised.body).toMatchObject({ status: 'draft', revisionOf: id });
    expect(revised.body.options.map((o: { name: string }) => o.name)).toEqual([
      'Good',
      'Better',
      'Best',
    ]);
    expect(revised.body.options[1].recommended).toBe(true);

    const old = await t.http.get(`/v1/proposals/${id}`).set(s.headers).expect(200);

    expect(old.body.status).toBe('withdrawn');

    const gone = await t.http.get(`/v1/public/links/${token}`).expect(410);

    expect(gone.body.code).toBe('link_revoked');

    const resend = await t.http.post(`/v1/proposals/${id}/send`).set(s.headers).send({});

    expect(resend.status).toBe(409);
    expect(resend.body.code).toBe('proposal_not_sendable');

    await t.http.post(`/v1/proposals/${revised.body.id}/send`).set(s.headers).send({}).expect(201);

    const withdrawn = await t.http
      .post(`/v1/proposals/${revised.body.id}/withdraw`)
      .set(s.headers)
      .expect(200);

    expect(withdrawn.body.status).toBe('withdrawn');
  });
});
