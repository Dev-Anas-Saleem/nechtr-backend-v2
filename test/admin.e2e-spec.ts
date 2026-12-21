import { eq } from 'drizzle-orm';

import { newId } from '../src/common/ids.js';
import { auditEvents, companySubscriptions } from '../src/database/schema/index.js';
import {
  createCompany,
  createTestApp,
  newUser,
  setPlatformRole,
  userId,
  type TestApp,
  type TestUser,
} from './helpers.js';

describe('admin controls for Nechtr staff', () => {
  let t: TestApp;
  let superAdmin: TestUser;
  let support: TestUser;
  let owner: TestUser;
  let companyId: string;
  const name = `Admin Test Lighting ${newId().slice(-6)}`;

  beforeAll(async () => {
    t = await createTestApp();
    superAdmin = newUser();
    support = newUser();
    owner = newUser();
    await setPlatformRole(t, superAdmin, 'super_admin');
    await setPlatformRole(t, support, 'support');
    companyId = await createCompany(t, owner, name);
  });
  afterAll(() => t.close());

  it('finds companies by name and shows one in detail, auditing the look', async () => {
    const list = await t.http
      .get(`/v1/admin/companies?q=${encodeURIComponent(name)}`)
      .set(support.auth)
      .expect(200);

    expect(list.body.items).toEqual([
      expect.objectContaining({ id: companyId, name, memberCount: 1, subscriptionStatus: null }),
    ]);

    const detail = await t.http
      .get(`/v1/admin/companies/${companyId}`)
      .set(support.auth)
      .expect(200);

    expect(detail.body).toMatchObject({
      id: companyId,
      members: [expect.objectContaining({ role: 'owner', status: 'active' })],
      subscription: { status: 'trialing', plan: { code: 'pro' } },
      paymentAccount: { connected: false },
      counts: { projects: 0, customers: 0, paymentsCents: 0 },
    });

    const viewed = await t.db.system((tx) =>
      tx.select().from(auditEvents).where(eq(auditEvents.action, 'admin.company_viewed')),
    );

    expect(viewed.some((row) => row.companyId === companyId)).toBe(true);
  });

  it('suspends a company so its members are locked out, then reactivates it', async () => {
    const headers = { ...owner.auth, 'X-Company-Id': companyId };

    await t.http
      .post(`/v1/admin/companies/${companyId}/suspend`)
      .set(support.auth)
      .send({ reason: 'Card disputes under review' })
      .expect(200)
      .expect((res) => expect(res.body.suspendedReason).toBe('Card disputes under review'));
    await t.http
      .get('/v1/companies/current')
      .set(headers)
      .expect(403)
      .expect((res) => expect(res.body.code).toBe('company_suspended'));
    await t.http
      .post(`/v1/admin/companies/${companyId}/suspend`)
      .set(support.auth)
      .send({ reason: 'again' })
      .expect(409);
    await t.http.post(`/v1/admin/companies/${companyId}/reactivate`).set(support.auth).expect(200);
    await t.http.get('/v1/companies/current').set(headers).expect(200);
  });

  it('comps a plan, and only super admins may', async () => {
    const until = new Date(Date.now() + 90 * 86_400_000).toISOString();

    await t.http
      .put(`/v1/admin/companies/${companyId}/subscription`)
      .set(support.auth)
      .send({ planCode: 'business', status: 'comped', until })
      .expect(403);

    const res = await t.http
      .put(`/v1/admin/companies/${companyId}/subscription`)
      .set(superAdmin.auth)
      .send({ planCode: 'business', status: 'comped', until })
      .expect(200);

    expect(res.body.subscription).toMatchObject({
      status: 'comped',
      active: true,
      plan: { code: 'business' },
    });

    const mine = await t.http
      .get('/v1/billing/subscription')
      .set({ ...owner.auth, 'X-Company-Id': companyId })
      .expect(200);

    expect(mine.body.usage[0]).toMatchObject({ metric: 'render', limit: null });

    // A company paying through Stripe is changed in Stripe, not here.
    await t.db.system((tx) =>
      tx
        .update(companySubscriptions)
        .set({ status: 'active', stripeSubscriptionId: `sub_${newId()}` })
        .where(eq(companySubscriptions.companyId, companyId)),
    );
    await t.http
      .put(`/v1/admin/companies/${companyId}/subscription`)
      .set(superAdmin.auth)
      .send({ planCode: 'starter', status: 'comped' })
      .expect(409)
      .expect((r) => expect(r.body.code).toBe('has_stripe_subscription'));
  });

  it('manages plans with their Stripe prices', async () => {
    const code = `test_${newId().slice(-8)}`;
    const created = await t.http
      .post('/v1/admin/plans')
      .set(superAdmin.auth)
      .send({
        code,
        name: 'Test plan',
        monthlyPriceCents: 1900,
        limits: { seats: 1, rendersPerMonth: 10, videosPerMonth: 0 },
      })
      .expect(201);

    expect(created.body).toMatchObject({ code, purchasable: false, active: true });

    const updated = await t.http
      .patch(`/v1/admin/plans/${created.body.id}`)
      .set(superAdmin.auth)
      .send({ version: created.body.version, stripePriceId: `price_${code}`, active: false })
      .expect(200);

    expect(updated.body).toMatchObject({ stripePriceId: `price_${code}`, active: false });

    await t.http
      .post('/v1/admin/plans')
      .set(superAdmin.auth)
      .send({ code, name: 'Again', monthlyPriceCents: 1, limits: updated.body.limits })
      .expect(409);
    await t.http
      .post('/v1/admin/plans')
      .set(support.auth)
      .send({ code: 'nope_x', name: 'X', monthlyPriceCents: 1, limits: updated.body.limits })
      .expect(403);

    const contractorView = await t.http
      .get('/v1/billing/plans')
      .set({ ...owner.auth, 'X-Company-Id': companyId })
      .expect(200);

    expect(contractorView.body.map((plan: { code: string }) => plan.code)).not.toContain(code);
  });

  it('gives and takes staff access, never your own', async () => {
    const person = newUser();
    const personId = await userId(t, person);
    const email = `${person.uid}@example.com`;
    const found = await t.http
      .get(`/v1/admin/users?email=${encodeURIComponent(email)}`)
      .set(support.auth)
      .expect(200);

    expect(found.body).toEqual([expect.objectContaining({ id: personId, platformRole: null })]);

    await t.http
      .put(`/v1/admin/users/${personId}/platform-role`)
      .set(superAdmin.auth)
      .send({ role: 'catalog_editor' })
      .expect(200)
      .expect((res) => expect(res.body.platformRole).toBe('catalog_editor'));
    await t.http
      .put(`/v1/admin/users/${await userId(t, superAdmin)}/platform-role`)
      .set(superAdmin.auth)
      .send({ role: null })
      .expect(409);

    const history = await t.http
      .get('/v1/admin/audit?platformOnly=true&action=user.')
      .set(support.auth)
      .expect(200);

    expect(history.body.items[0]).toMatchObject({
      action: 'user.platform_role_changed',
      targetId: personId,
      companyId: null,
    });
  });

  it('shows the platform numbers', async () => {
    const res = await t.http.get('/v1/admin/metrics').set(support.auth).expect(200);

    expect(res.body).toMatchObject({
      period: new Date().toISOString().slice(0, 7),
      companies: expect.any(Number),
      mrrCents: expect.any(Number),
      clientPaymentsCents: expect.any(Number),
    });
    expect(res.body.companies).toBeGreaterThan(0);
    await t.http.get('/v1/admin/metrics').set(owner.auth).expect(403);
  });
});
