import { eq } from 'drizzle-orm';
import { PDFDocument } from 'pdf-lib';

import { proposals } from '../src/database/schema/index.js';
import { createTestApp, waitFor, type TestApp } from './helpers.js';
import { setUpProposalCompany, THREE_OPTIONS, type ProposalSetup } from './proposal-helpers.js';

/** A 1×1 PNG: stands in for a signature drawn on a phone. */
const DRAWN =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

interface Sent {
  id: string;
  token: string;
  url: string;
  documentId: string;
  options: Array<{ id: string; name: string }>;
}

describe('signing proposals', () => {
  let t: TestApp;
  let s: ProposalSetup;

  beforeAll(async () => {
    t = await createTestApp({ worker: true });
    s = await setUpProposalCompany(t);
  });
  afterAll(() => t.close());

  /** A sent proposal whose PDF is ready, as the homeowner gets it. */
  async function sendOne(): Promise<Sent> {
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

    return {
      id: draft.body.id,
      url: sent.body.link.url,
      token: sent.body.link.url.split('/').pop(),
      documentId: sent.body.document.id,
      options: draft.body.options,
    };
  }

  function sign(token: string, body: object) {
    return t.http
      .post(`/v1/public/links/${token}/proposal/sign`)
      .set('User-Agent', 'Test phone')
      .send(body);
  }

  it('shows the homeowner the options and prices, but never the cost or markup', async () => {
    const sent = await sendOne();
    const res = await t.http.get(`/v1/public/links/${sent.token}/proposal`).expect(200);

    expect(res.body).toMatchObject({
      company: { name: 'Glow Landscape Lighting' },
      clientName: 'Pat Johnson',
      status: 'sent',
      terms: '50% deposit to schedule, balance on completion.',
    });
    expect(res.body.options.map((o: { name: string }) => o.name)).toEqual([
      'Good',
      'Better',
      'Best',
    ]);
    expect(res.body.options[1].recommended).toBe(true);
    expect(res.body.options[0].price).toMatchObject({
      materialsCents: 135_000,
      totalCents: 180_138,
    });
    expect(res.body.options[0].price).not.toHaveProperty('materialCostCents');
    expect(res.body.options[0].price).not.toHaveProperty('markupCents');
    expect(res.body.consentText).toContain('Glow Landscape Lighting');
    expect(res.body.documentUrl).toContain(`/documents/${sent.documentId}.pdf`);
  });

  it('signs: keeps the evidence, makes the signed copy, wins the project and tells everyone', async () => {
    const sent = await sendOne();
    const better = sent.options[1]!;
    const res = await sign(sent.token, {
      optionId: better.id,
      signerName: 'Pat Johnson',
      signatureImage: DRAWN,
      agree: true,
    }).expect(200);

    expect(res.body).toMatchObject({
      status: 'signed',
      acceptedOptionId: better.id,
      signerName: 'Pat Johnson',
    });

    const proposal = await t.http.get(`/v1/proposals/${sent.id}`).set(s.headers).expect(200);
    const original = await t.http.get(`/v1/documents/${sent.documentId}`).set(s.headers);
    const signature = await t.http
      .get(`/v1/proposals/${sent.id}/signature`)
      .set(s.headers)
      .expect(200);

    expect(proposal.body).toMatchObject({ status: 'signed', acceptedOptionId: better.id });
    expect(signature.body).toMatchObject({
      optionName: 'Better',
      totalCents: proposal.body.options[1].price.totalCents,
      signerName: 'Pat Johnson',
      method: 'drawn',
      signatureImage: DRAWN,
      documentId: sent.documentId,
      documentSha256: original.body.sha256,
      userAgent: 'Test phone',
    });
    expect(signature.body.ipAddress).toEqual(expect.any(String));

    // The signed copy: the same pages, then the signature certificate.
    const copy = await waitFor(async () => {
      const doc = await t.http
        .get(`/v1/documents/${proposal.body.signedDocumentId}`)
        .set(s.headers);

      return doc.body.status === 'ready' ? doc.body : undefined;
    });

    expect(copy.kind).toBe('signed_proposal');
    expect(copy.pageCount).toBeGreaterThan(original.body.pageCount);

    const stored = t.storage.objects.get(`companies/${s.companyId}/documents/${copy.id}.pdf`);
    const pdf = await PDFDocument.load(stored!.body!);

    expect(pdf.getTitle()).toMatch(/^Signed proposal \d+/);

    const project = await t.http.get(`/v1/projects/${s.projectId}`).set(s.headers).expect(200);

    expect(project.body.stage).toBe('won');

    const notification = await waitFor(async () => {
      const list = await t.http.get('/v1/notifications').set(s.headers);

      return list.body.items.find(
        (n: { type: string; data: { proposalId?: string } }) =>
          n.type === 'proposal.signed' && n.data.proposalId === sent.id,
      );
    });

    expect(notification.title).toMatch(/^Pat Johnson signed proposal \d+$/);
    expect(notification.body).toContain('Better');

    // The client gets their copy through the same link, which now lasts a year.
    const email = await waitFor(async () =>
      t.email.sent.find((m) => m.subject?.startsWith('Signed:') && m.text.includes(sent.url)),
    );

    expect(email.to).toBe('pat@example.com');

    const opened = await t.http
      .get(`/v1/public/links/${sent.token}`)
      .set('Accept', 'application/json')
      .expect(200);

    expect(opened.body.document).toMatchObject({ kind: 'signed_proposal' });
    expect(new Date(opened.body.expiresAt).getTime()).toBeGreaterThan(
      Date.now() + 300 * 86_400_000,
    );

    const history = await t.http
      .get(`/v1/audit-events?targetType=proposal&targetId=${sent.id}`)
      .set(s.headers)
      .expect(200);

    expect(history.body.items.map((e: { action: string }) => e.action)).toContain(
      'proposal.signed',
    );
  });

  it('refuses no consent, a bad signature, an unknown option and a second signature', async () => {
    const sent = await sendOne();
    const good = sent.options[0]!;
    const base = { optionId: good.id, signerName: 'Pat Johnson', agree: true };

    expect((await sign(sent.token, { ...base, agree: false })).body.code).toBe('consent_required');
    expect(
      (await sign(sent.token, { ...base, signatureImage: 'data:image/png;base64,AAAA' })).body.code,
    ).toBe('signature_invalid');

    const other = await sendOne();

    await sign(sent.token, { ...base, optionId: other.options[0]!.id }).expect(404);
    await sign(sent.token, base).expect(200);

    const twice = await sign(sent.token, base).expect(409);

    expect(twice.body.code).toBe('proposal_already_signed');

    const decline = await t.http
      .post(`/v1/public/links/${sent.token}/proposal/decline`)
      .send({})
      .expect(409);

    expect(decline.body.code).toBe('proposal_already_signed');

    // A typed signature is enough.
    const typed = await t.http.get(`/v1/proposals/${sent.id}/signature`).set(s.headers).expect(200);

    expect(typed.body).toMatchObject({ method: 'typed', signatureImage: null });
  });

  it('declines with a reason and tells the sender', async () => {
    const sent = await sendOne();
    const res = await t.http
      .post(`/v1/public/links/${sent.token}/proposal/decline`)
      .send({ reason: 'Going with a smaller budget this year' })
      .expect(200);

    expect(res.body.status).toBe('declined');

    const proposal = await t.http.get(`/v1/proposals/${sent.id}`).set(s.headers).expect(200);

    expect(proposal.body).toMatchObject({
      status: 'declined',
      declineReason: 'Going with a smaller budget this year',
    });

    const notification = await waitFor(async () => {
      const list = await t.http.get('/v1/notifications').set(s.headers);

      return list.body.items.find(
        (n: { type: string; data: { proposalId?: string } }) =>
          n.type === 'proposal.declined' && n.data.proposalId === sent.id,
      );
    });

    expect(notification.body).toBe('"Going with a smaller budget this year"');

    // Declined proposals can be revised into a new draft.
    await t.http.post(`/v1/proposals/${sent.id}/revise`).set(s.headers).expect(201);
  });

  it('refuses an expired or replaced proposal', async () => {
    const expired = await sendOne();

    await t.db.system((tx) =>
      tx
        .update(proposals)
        .set({ validUntil: new Date(Date.now() - 1000) })
        .where(eq(proposals.id, expired.id)),
    );

    const late = await sign(expired.token, {
      optionId: expired.options[0]!.id,
      signerName: 'Pat Johnson',
      agree: true,
    }).expect(410);

    expect(late.body.code).toBe('proposal_expired');

    const view = await t.http.get(`/v1/public/links/${expired.token}/proposal`).expect(200);

    expect(view.body.status).toBe('expired');

    const replaced = await sendOne();

    await t.http.post(`/v1/proposals/${replaced.id}/revise`).set(s.headers).expect(201);

    const gone = await t.http.get(`/v1/public/links/${replaced.token}/proposal`).expect(410);

    expect(gone.body.code).toBe('link_revoked');
  });
});
