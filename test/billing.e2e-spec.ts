import { eq } from 'drizzle-orm';

import { newId } from '../src/common/ids.js';
import { companySubscriptions, plans, stripeEvents } from '../src/database/schema/index.js';
import {
  addMember,
  allowAi,
  createCatalogFixture,
  createCompany,
  createSceneWithPhoto,
  createTestApp,
  newUser,
  sendStripeEvent,
  waitFor,
  type TestApp,
} from './helpers.js';

interface Subscription {
  plan: { code: string; limits: { rendersPerMonth: number | null } };
  status: string;
  active: boolean;
  trialEndsAt: string | null;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  hasBillingAccount: boolean;
  usage: { metric: string; used: number; limit: number | null }[];
  seats: { used: number; limit: number | null };
}

describe('subscriptions and plan limits (Stripe Billing)', () => {
  let t: TestApp;
  let headers: Record<string, string>;
  let companyId: string;
  let fixtureId: string;
  const priceId = `price_test_${newId().slice(-8)}`;
  const subscriptionId = `sub_test_${newId().slice(-10)}`;
  let planId: string;

  beforeAll(async () => {
    t = await createTestApp({ worker: true });
    const owner = newUser();

    companyId = await createCompany(t, owner);
    await allowAi(t, owner);
    headers = { ...owner.auth, 'X-Company-Id': companyId };
    fixtureId = await createCatalogFixture(t);
    planId = newId();
    // A plan of its own with a tiny render limit, so the test can reach it.
    await t.db.system((tx) =>
      tx.insert(plans).values({
        id: planId,
        code: `tiny_${planId.slice(-8)}`,
        name: 'Tiny',
        monthlyPriceCents: 1000,
        stripePriceId: priceId,
        limits: { seats: 2, rendersPerMonth: 1, videosPerMonth: 0 },
      }),
    );
  });
  afterAll(() => t.close());

  async function subscription(): Promise<Subscription> {
    const res = await t.http.get('/v1/billing/subscription').set(headers).expect(200);

    return res.body as Subscription;
  }

  async function requestRender(expected: number) {
    const scene = await createSceneWithPhoto(t, headers);

    await t.http
      .post(`/v1/projects/${scene.projectId}/scenes/${scene.sceneId}/placements`)
      .set(headers)
      .send({ fixtureId, x: 0.3, y: 0.7, aimDeg: 0 })
      .expect(201);

    return t.http
      .post(`/v1/projects/${scene.projectId}/scenes/${scene.sceneId}/renders`)
      .set(headers)
      .expect(expected);
  }

  it('lists the plans and starts every company on a free trial', async () => {
    const list = await t.http.get('/v1/billing/plans').set(headers).expect(200);
    const codes = (list.body as { code: string }[]).map((plan) => plan.code);

    expect(codes).toEqual(expect.arrayContaining(['starter', 'pro', 'business']));

    const current = await subscription();

    expect(current).toMatchObject({
      status: 'trialing',
      active: true,
      plan: { code: 'pro' },
      hasBillingAccount: false,
      seats: { used: 1, limit: 10 },
    });
    expect(new Date(current.trialEndsAt!).getTime()).toBeGreaterThan(Date.now() + 13 * 86_400_000);
    expect(current.usage).toEqual([
      { metric: 'render', used: 0, limit: 500 },
      { metric: 'video', used: 0, limit: 50 },
    ]);
  });

  it('sends the owner to Stripe Checkout, carrying the trial over', async () => {
    const res = await t.http
      .post('/v1/billing/subscription/checkout')
      .set(headers)
      .send({ planCode: `tiny_${planId.slice(-8)}` })
      .expect(200);

    expect(res.body).toMatchObject({ url: expect.stringContaining('checkout.stripe.test') });

    const checkout = t.stripe.subscriptionCheckouts.at(-1)!;

    expect(checkout).toMatchObject({ priceId, metadata: { companyId, planId } });
    expect(checkout.trialEnd).toBeInstanceOf(Date);
    expect(t.stripe.customers.at(-1)!.idempotencyKey).toBe(`nechtr-customer-${companyId}`);
    expect((await subscription()).hasBillingAccount).toBe(true);
  });

  it('refuses plans without a Stripe price, and roles that do not manage billing', async () => {
    await t.http
      .post('/v1/billing/subscription/checkout')
      .set(headers)
      .send({ planCode: 'business' })
      .expect(409)
      .expect((res) => expect(res.body.code).toBe('plan_not_purchasable'));

    const sales = newUser();

    await addMember(t, companyId, sales, 'admin');
    await t.http
      .post('/v1/billing/subscription/checkout')
      .set({ ...sales.auth, 'X-Company-Id': companyId })
      .send({ planCode: 'pro' })
      .expect(403);
  });

  it('applies subscription webhooks once, in order, and enforces the plan limit', async () => {
    const [row] = await t.db.system((tx) =>
      tx.select().from(companySubscriptions).where(eq(companySubscriptions.companyId, companyId)),
    );
    const periodEnd = Math.floor(Date.now() / 1000) + 30 * 86_400;
    const subscriptionObject = {
      id: subscriptionId,
      object: 'subscription',
      customer: row!.stripeCustomerId,
      status: 'active',
      cancel_at_period_end: false,
      canceled_at: null,
      trial_end: null,
      metadata: { companyId, planId },
      items: { data: [{ price: { id: priceId }, current_period_end: periodEnd }] },
    };
    const eventId = `evt_sub_${newId().slice(-10)}`;
    const first = await sendStripeEvent(t, 'customer.subscription.created', subscriptionObject, {
      id: eventId,
    });
    const again = await sendStripeEvent(t, 'customer.subscription.created', subscriptionObject, {
      id: eventId,
    });

    expect(first).toEqual({ received: true, handled: true, duplicate: false });
    expect(again).toEqual({ received: true, handled: true, duplicate: true });

    const active = await waitFor(async () => {
      const current = await subscription();

      return current.status === 'active' ? current : undefined;
    });

    expect(active).toMatchObject({ plan: { code: `tiny_${planId.slice(-8)}` }, active: true });
    expect(new Date(active.currentPeriodEnd!).getTime()).toBe(periodEnd * 1000);

    // An older event arriving late does not undo the newer state.
    await sendStripeEvent(
      t,
      'customer.subscription.updated',
      { ...subscriptionObject, status: 'past_due' },
      { created: new Date(Date.now() - 3600_000) },
    );
    await waitFor(async () => {
      const stored = await t.db.system((tx) =>
        tx.select().from(stripeEvents).where(eq(stripeEvents.companyId, companyId)),
      );

      return stored.length === 2 && stored.every((event) => event.processedAt) ? true : undefined;
    });

    expect((await subscription()).status).toBe('active');

    // One render a month on this plan: the second is refused and not counted.
    await requestRender(202);
    const refused = await requestRender(402);

    expect(refused.body).toMatchObject({ code: 'plan_limit_reached', metric: 'render', limit: 1 });
    expect((await subscription()).usage[0]).toMatchObject({ used: 1, limit: 1 });
  });

  it('stops AI work when the subscription is cancelled', async () => {
    const [row] = await t.db.system((tx) =>
      tx.select().from(companySubscriptions).where(eq(companySubscriptions.companyId, companyId)),
    );

    await sendStripeEvent(t, 'customer.subscription.deleted', {
      id: subscriptionId,
      object: 'subscription',
      customer: row!.stripeCustomerId,
      status: 'canceled',
      canceled_at: Math.floor(Date.now() / 1000),
      metadata: {},
      items: { data: [{ price: { id: priceId }, current_period_end: 0 }] },
    });

    const ended = await waitFor(async () => {
      const current = await subscription();

      return current.status === 'canceled' ? current : undefined;
    });

    expect(ended.active).toBe(false);

    const refused = await requestRender(402);

    expect(refused.body.code).toBe('subscription_inactive');
  });

  it('refuses unsigned webhooks and ignores events it does not act on', async () => {
    await t.http
      .post('/v1/webhooks/stripe')
      .set('Content-Type', 'application/json')
      .set('Stripe-Signature', 't=1,v1=bad')
      .send(JSON.stringify({ id: 'evt_x', type: 'customer.subscription.updated' }))
      .expect(400)
      .expect((res) => expect(res.body.code).toBe('invalid_signature'));

    expect(await sendStripeEvent(t, 'balance.available', { object: 'balance' })).toEqual({
      received: true,
      handled: false,
    });
  });
});
