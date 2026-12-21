import { and, eq } from 'drizzle-orm';
import { PDFDocument } from 'pdf-lib';

import { auditEvents, notifications, paymentAccounts } from '../src/database/schema/index.js';
import {
  addMember,
  createTestApp,
  newUser,
  sendStripeEvent,
  userId,
  waitFor,
  type TestApp,
} from './helpers.js';
import { setUpProposalCompany, THREE_OPTIONS, type ProposalSetup } from './proposal-helpers.js';

interface Invoice {
  id: string;
  number: number | null;
  kind: string;
  status: string;
  title: string;
  totalCents: number;
  amountPaidCents: number;
  balanceCents: number;
  lines: { description: string; amountCents: number }[];
  documentId: string | null;
  payments: { amountCents: number; method: string; status: string; online: boolean }[];
  version: number;
}

/** "Good" in THREE_OPTIONS: $1,801.38 with tax, 50% deposit. */
const GOOD_TOTAL = 180_138;
const GOOD_DEPOSIT = 90_069;

describe('invoices and client payments (Stripe Connect)', () => {
  let t: TestApp;
  let s: ProposalSetup;
  let proposalId: string;

  beforeAll(async () => {
    t = await createTestApp({ worker: true });
    s = await setUpProposalCompany(t);
    proposalId = await signedProposal();
  });
  afterAll(() => t.close());

  /** A proposal the client signed, choosing "Good". */
  async function signedProposal(): Promise<string> {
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

    return draft.body.id as string;
  }

  function fromProposal(body: object) {
    return t.http
      .post(`/v1/projects/${s.projectId}/invoices/from-proposal`)
      .set(s.headers)
      .send({ proposalId, ...body });
  }

  async function sendInvoice(id: string): Promise<{ token: string; invoice: Invoice }> {
    const res = await t.http
      .post(`/v1/invoices/${id}/send`)
      .set(s.headers)
      .send({ channel: 'link' })
      .expect(200);

    return {
      token: (res.body.link.url as string).split('/').pop()!,
      invoice: res.body.invoice as Invoice,
    };
  }

  it('bills the deposit of a signed proposal, then the balance, never more', async () => {
    const deposit = (await fromProposal({ kind: 'deposit' }).expect(201)).body as Invoice;

    expect(deposit).toMatchObject({
      kind: 'deposit',
      status: 'draft',
      number: null,
      totalCents: GOOD_DEPOSIT,
      balanceCents: GOOD_DEPOSIT,
    });
    expect(deposit.lines[0]!.description).toContain('Deposit to start the work');

    await fromProposal({ kind: 'deposit' })
      .expect(409)
      .expect((res) => expect(res.body.code).toBe('deposit_already_invoiced'));
    await fromProposal({ kind: 'progress' })
      .expect(409)
      .expect((res) => expect(res.body.code).toBe('amount_required'));

    const final = (await fromProposal({ kind: 'final' }).expect(201)).body as Invoice;

    expect(final.totalCents).toBe(GOOD_TOTAL - GOOD_DEPOSIT);
    expect(final.title).toMatch(/^Final payment: /);

    await fromProposal({ kind: 'final' })
      .expect(409)
      .expect((res) => expect(res.body.code).toBe('already_fully_invoiced'));

    // A draft can be deleted, and then billed again.
    await t.http.delete(`/v1/invoices/${final.id}`).set(s.headers).expect(204);
    await fromProposal({ kind: 'final' }).expect(201);
  });

  it('refuses proposals that are not signed', async () => {
    const draft = await t.http
      .post(`/v1/projects/${s.projectId}/proposals`)
      .set(s.headers)
      .send(THREE_OPTIONS(s.bomId))
      .expect(201);

    await t.http
      .post(`/v1/projects/${s.projectId}/invoices/from-proposal`)
      .set(s.headers)
      .send({ proposalId: draft.body.id, kind: 'deposit' })
      .expect(409)
      .expect((res) => expect(res.body.code).toBe('proposal_not_signed'));
  });

  it('writes invoices by hand with tax, numbers them when issued and makes the PDF', async () => {
    const created = await t.http
      .post(`/v1/projects/${s.projectId}/invoices`)
      .set(s.headers)
      .send({
        kind: 'other',
        title: 'Service call',
        lines: [
          { description: 'Service visit', quantity: 1, unitPriceCents: 12_500 },
          { description: 'Replacement lamp', quantity: 2, unitPriceCents: 1_999 },
        ],
        taxRatePercent: 8.25,
        dueOn: '2099-01-31',
      })
      .expect(201);
    const draft = created.body as Invoice & { subtotalCents: number; taxCents: number };

    expect(draft).toMatchObject({ subtotalCents: 16_498, taxCents: 1_361, totalCents: 17_859 });

    const edited = await t.http
      .patch(`/v1/invoices/${draft.id}`)
      .set(s.headers)
      .send({ version: draft.version, notes: 'Thank you!' })
      .expect(200);

    await t.http
      .patch(`/v1/invoices/${draft.id}`)
      .set(s.headers)
      .send({ version: draft.version, notes: 'stale' })
      .expect(409);

    const issued = (await t.http.post(`/v1/invoices/${draft.id}/issue`).set(s.headers).expect(200))
      .body as Invoice;

    expect(issued).toMatchObject({ status: 'open', number: expect.any(Number) });
    expect(issued.number).toBeGreaterThanOrEqual(1001);
    expect(edited.body.notes).toBe('Thank you!');

    await t.http
      .patch(`/v1/invoices/${draft.id}`)
      .set(s.headers)
      .send({ version: issued.version, notes: 'too late' })
      .expect(409)
      .expect((res) => expect(res.body.code).toBe('invoice_not_draft'));

    const pdf = await waitFor(async () => {
      const res = await t.http.get(`/v1/documents/${issued.documentId}`).set(s.headers);

      return res.body.status === 'ready' ? res.body : undefined;
    });

    expect(pdf).toMatchObject({ kind: 'invoice', title: `Invoice ${issued.number}: Service call` });

    const stored = t.storage.objects.get(
      [...t.storage.objects.keys()].find((key) => key.includes(issued.documentId!))!,
    );

    expect((await PDFDocument.load(stored!.body!)).getPageCount()).toBeGreaterThanOrEqual(1);
  });

  it('takes the payment online through the client link and tells whoever issued it', async () => {
    const deposit = (
      await t.http.get(`/v1/projects/${s.projectId}/invoices`).set(s.headers).expect(200)
    ).body.find((invoice: Invoice) => invoice.kind === 'deposit') as Invoice;
    const { token, invoice } = await sendInvoice(deposit.id);

    expect(invoice).toMatchObject({ status: 'open', number: expect.any(Number) });

    // No payment account yet: the page shows the invoice but no Pay button.
    const before = await t.http.get(`/v1/public/links/${token}/invoice`).expect(200);

    expect(before.body).toMatchObject({
      company: { name: 'Glow Landscape Lighting' },
      clientName: 'Pat Johnson',
      totalCents: GOOD_DEPOSIT,
      balanceCents: GOOD_DEPOSIT,
      canPayOnline: false,
    });
    await t.http
      .post(`/v1/public/links/${token}/invoice/checkout`)
      .expect(409)
      .expect((res) => expect(res.body.code).toBe('online_payment_unavailable'));

    // The owner sets up Stripe; Stripe says the account can take payments.
    await t.http.post('/v1/payments/account/onboarding').set(s.headers).expect(200);
    const account = (await t.http.get('/v1/payments/account').set(s.headers).expect(200)).body;

    expect(account).toMatchObject({ connected: true, chargesEnabled: false });

    expect(t.stripe.accounts.at(-1)!.idempotencyKey).toBe(`nechtr-account-${s.companyId}`);

    const stripeAccountId = await stripeAccountIdOf(t, s.companyId);

    await sendStripeEvent(
      t,
      'account.updated',
      {
        id: stripeAccountId,
        object: 'account',
        charges_enabled: true,
        payouts_enabled: true,
        details_submitted: true,
        country: 'US',
        requirements: { currently_due: [] },
      },
      { account: stripeAccountId },
    );
    await waitFor(async () => {
      const res = await t.http.get('/v1/payments/account').set(s.headers);

      return res.body.chargesEnabled ? true : undefined;
    });

    const checkout = await t.http.post(`/v1/public/links/${token}/invoice/checkout`).expect(200);

    expect(checkout.body.url).toContain('checkout.stripe.test');

    const asked = t.stripe.paymentCheckouts.at(-1)!;

    expect(asked.input).toMatchObject({
      accountId: stripeAccountId,
      amountCents: GOOD_DEPOSIT,
      currency: 'USD',
      applicationFeeCents: 0,
      metadata: { companyId: s.companyId, invoiceId: deposit.id },
    });

    // Stripe says the card payment went through (a Connect event, on the contractor's account).
    const session = {
      id: checkout.body.sessionId,
      object: 'checkout.session',
      mode: 'payment',
      amount_total: GOOD_DEPOSIT,
      currency: 'usd',
      payment_status: 'paid',
      payment_intent: `pi_${deposit.id.slice(-8)}`,
      metadata: asked.input.metadata,
    };

    await sendStripeEvent(t, 'checkout.session.completed', session, { account: stripeAccountId });
    await sendStripeEvent(t, 'checkout.session.completed', session, { account: stripeAccountId });

    const paid = await waitFor(async () => {
      const res = await t.http.get(`/v1/invoices/${deposit.id}`).set(s.headers);

      return res.body.status === 'paid' ? (res.body as Invoice) : undefined;
    });

    expect(paid).toMatchObject({ amountPaidCents: GOOD_DEPOSIT, balanceCents: 0 });
    expect(paid.payments).toEqual([
      expect.objectContaining({
        amountCents: GOOD_DEPOSIT,
        method: 'card',
        status: 'succeeded',
        online: true,
      }),
    ]);

    const ownerId = await userId(t, s.owner);
    const told = await waitFor(async () => {
      const [row] = await t.db.system((tx) =>
        tx
          .select()
          .from(notifications)
          .where(
            and(eq(notifications.type, 'payment.received'), eq(notifications.userId, ownerId)),
          ),
      );

      return row;
    });

    expect(told.title).toBe('Pat Johnson paid $900.69');

    const after = await t.http.get(`/v1/public/links/${token}/invoice`).expect(200);

    expect(after.body).toMatchObject({ status: 'paid', balanceCents: 0, canPayOnline: false });
    await t.http
      .post(`/v1/public/links/${token}/invoice/checkout`)
      .expect(409)
      .expect((res) => expect(res.body.code).toBe('invoice_already_paid'));

    // A refund in Stripe re-opens it.
    await sendStripeEvent(
      t,
      'charge.refunded',
      {
        id: 'ch_1',
        object: 'charge',
        payment_intent: session.payment_intent,
        amount_refunded: GOOD_DEPOSIT,
        refunded: true,
      },
      { account: stripeAccountId },
    );

    const refunded = await waitFor(async () => {
      const res = await t.http.get(`/v1/invoices/${deposit.id}`).set(s.headers);

      return res.body.status === 'open' ? (res.body as Invoice) : undefined;
    });

    expect(refunded.payments[0]).toMatchObject({ status: 'refunded' });
    expect(refunded.amountPaidCents).toBe(0);
  });

  it('records checks by hand, refuses overpaying, and only voids unpaid invoices', async () => {
    const final = (
      await t.http.get(`/v1/projects/${s.projectId}/invoices`).set(s.headers).expect(200)
    ).body.find((invoice: Invoice) => invoice.kind === 'final') as Invoice;

    await t.http
      .post(`/v1/invoices/${final.id}/payments`)
      .set(s.headers)
      .send({ amountCents: 1000, method: 'check' })
      .expect(409)
      .expect((res) => expect(res.body.code).toBe('invoice_not_open'));
    await t.http.post(`/v1/invoices/${final.id}/issue`).set(s.headers).expect(200);
    await t.http
      .post(`/v1/invoices/${final.id}/payments`)
      .set(s.headers)
      .send({ amountCents: final.totalCents + 1, method: 'check' })
      .expect(422)
      .expect((res) => expect(res.body.code).toBe('payment_exceeds_balance'));

    const part = await t.http
      .post(`/v1/invoices/${final.id}/payments`)
      .set(s.headers)
      .send({ amountCents: 50_000, method: 'check', reference: 'Check 1042' })
      .expect(200);

    expect(part.body).toMatchObject({
      status: 'partially_paid',
      amountPaidCents: 50_000,
      balanceCents: final.totalCents - 50_000,
    });

    await t.http
      .post(`/v1/invoices/${final.id}/void`)
      .set(s.headers)
      .send({ reason: 'oops' })
      .expect(409)
      .expect((res) => expect(res.body.code).toBe('invoice_has_payments'));

    const rest = await t.http
      .post(`/v1/invoices/${final.id}/payments`)
      .set(s.headers)
      .send({ amountCents: final.totalCents - 50_000, method: 'cash' })
      .expect(200);

    expect(rest.body.status).toBe('paid');

    const audited = await t.db.system((tx) =>
      tx.select().from(auditEvents).where(eq(auditEvents.targetType, 'payment')),
    );

    expect(audited.filter((row) => row.companyId === s.companyId).length).toBeGreaterThanOrEqual(2);

    // The receivables list filters by status.
    const paidList = await t.http.get('/v1/invoices?status=paid').set(s.headers).expect(200);

    expect(paidList.body.items.map((invoice: Invoice) => invoice.id)).toContain(final.id);
  });

  it('voids an unpaid invoice and turns off its links', async () => {
    const created = await t.http
      .post(`/v1/projects/${s.projectId}/invoices`)
      .set(s.headers)
      .send({ kind: 'other', lines: [{ description: 'Extra', quantity: 1, unitPriceCents: 500 }] })
      .expect(201);
    const { token } = await sendInvoice(created.body.id);
    const voided = await t.http
      .post(`/v1/invoices/${created.body.id}/void`)
      .set(s.headers)
      .send({ reason: 'Billed twice' })
      .expect(200);

    expect(voided.body).toMatchObject({
      status: 'void',
      balanceCents: 0,
      voidReason: 'Billed twice',
    });
    await t.http.get(`/v1/public/links/${token}/invoice`).expect(410);
  });

  it('lets sales bill clients, but only admins record payments and only owners set up Stripe', async () => {
    const sales = newUser();
    const admin = newUser();

    await addMember(t, s.companyId, sales, 'sales');
    await addMember(t, s.companyId, admin, 'admin');
    const salesHeaders = { ...sales.auth, 'X-Company-Id': s.companyId };
    const adminHeaders = { ...admin.auth, 'X-Company-Id': s.companyId };
    const invoice = await t.http
      .post(`/v1/projects/${s.projectId}/invoices`)
      .set(salesHeaders)
      .send({ kind: 'other', lines: [{ description: 'Extra', quantity: 1, unitPriceCents: 500 }] })
      .expect(201);

    await t.http.post(`/v1/invoices/${invoice.body.id}/issue`).set(salesHeaders).expect(200);
    await t.http
      .post(`/v1/invoices/${invoice.body.id}/payments`)
      .set(salesHeaders)
      .send({ amountCents: 500, method: 'cash' })
      .expect(403);
    await t.http
      .post(`/v1/invoices/${invoice.body.id}/payments`)
      .set(adminHeaders)
      .send({ amountCents: 500, method: 'cash' })
      .expect(200);
    await t.http.post('/v1/payments/account/onboarding').set(adminHeaders).expect(403);
  });
});

/** The Stripe account id the company's payment account was given. */
async function stripeAccountIdOf(t: TestApp, companyId: string): Promise<string> {
  const [row] = await t.db.system((tx) =>
    tx.select().from(paymentAccounts).where(eq(paymentAccounts.companyId, companyId)),
  );

  return row!.stripeAccountId;
}
