import { and, eq } from 'drizzle-orm';

import { newId } from '../src/common/ids.js';
import {
  companies,
  companyInvites,
  companySubscriptions,
  messages,
  plans,
} from '../src/database/schema/index.js';
import {
  addMember,
  createCompany,
  createTestApp,
  newUser,
  userId,
  waitFor,
  type TestApp,
  type TestUser,
} from './helpers.js';

interface Invite {
  id: string;
  email: string;
  role: string;
  status: string;
  acceptUrl: string;
  emailStatus: string | null;
}

describe('team: invites, roles, removing and leaving', () => {
  let t: TestApp;
  let owner: TestUser;
  let companyId: string;
  let headers: Record<string, string>;

  beforeAll(async () => {
    t = await createTestApp({ worker: true });
  });
  beforeEach(async () => {
    owner = newUser();
    companyId = await createCompany(t, owner, 'Glow Co');
    headers = as(owner);
  });
  afterAll(() => t.close());

  const as = (user: TestUser) => ({ ...user.auth, 'X-Company-Id': companyId });
  const emailOf = (user: TestUser) => `${user.uid}@example.com`;
  const tokenOf = (invite: Invite) => invite.acceptUrl.split('/').at(-1)!;

  async function invite(email: string, role = 'designer', status = 201): Promise<Invite> {
    const res = await t.http
      .post('/v1/companies/current/invites')
      .set(headers)
      .send({ email, role })
      .expect(status);

    return res.body as Invite;
  }

  async function answer(user: TestUser, how: 'accept' | 'decline', body: object, status: number) {
    const res = await t.http
      .post(`/v1/me/invitations/${how}`)
      .set(user.auth)
      .send(body)
      .expect(status);

    return res.body as Record<string, unknown>;
  }

  async function seats(): Promise<{ used: number; invited: number; limit: number | null }> {
    const res = await t.http.get('/v1/billing/subscription').set(headers).expect(200);

    return (res.body as { seats: { used: number; invited: number; limit: number | null } }).seats;
  }

  /** Puts the company on a plan with this many seats. */
  async function limitSeats(count: number): Promise<void> {
    const planId = newId();

    await seats(); // starts the trial, so there is a row to change
    await t.db.system(async (tx) => {
      await tx.insert(plans).values({
        id: planId,
        code: `seats_${planId.slice(-8)}`,
        name: 'Small',
        monthlyPriceCents: 1000,
        active: false,
        limits: { seats: count, rendersPerMonth: 1, videosPerMonth: 0 },
      });
      await tx
        .update(companySubscriptions)
        .set({ planId })
        .where(eq(companySubscriptions.companyId, companyId));
    });
  }

  async function expire(inviteId: string): Promise<void> {
    await asOwnerRole((tx) =>
      tx
        .update(companyInvites)
        .set({ expiresAt: new Date(Date.now() - 1000) })
        .where(eq(companyInvites.id, inviteId)),
    );
  }

  function asOwnerRole<T>(fn: Parameters<typeof t.db.tenant<T>>[0]): Promise<T> {
    return t.db.tenant(fn, { companyId, userId: null });
  }

  async function memberVersion(user: TestUser): Promise<number> {
    const id = await userId(t, user);
    const res = await t.http.get('/v1/companies/current/members').set(headers).expect(200);

    return (res.body as { userId: string; version: number }[]).find((m) => m.userId === id)!
      .version;
  }

  it('emails an invite whose link lets someone join with its role, and tells the inviter', async () => {
    const mike = newUser();
    const created = await invite(`  ${emailOf(mike).toUpperCase()} `.trim(), 'installer');

    expect(created).toMatchObject({ email: emailOf(mike), role: 'installer', status: 'pending' });

    const email = await waitFor(() =>
      Promise.resolve(t.email.sent.find((sent) => sent.to === emailOf(mike))),
    );

    expect(email.subject).toBe('Join Glow Co on Nechtr');
    expect(email.text).toContain(created.acceptUrl);
    await waitFor(async () => {
      const list = await t.http.get('/v1/companies/current/invites').set(headers).expect(200);

      return (list.body as Invite[])[0]?.emailStatus === 'sent' ? true : undefined;
    });

    // Before signing in, the link says what it is for.
    const preview = await t.http.get(`/v1/public/invitations/${tokenOf(created)}`).expect(200);

    expect(preview.body).toMatchObject({ companyName: 'Glow Co', role: 'installer' });

    const joined = await answer(mike, 'accept', { token: tokenOf(created) }, 200);

    expect(joined).toEqual({ companyId, companyName: 'Glow Co', role: 'installer' });
    // A retry after a lost response gets the same answer.
    expect(await answer(mike, 'accept', { token: tokenOf(created) }, 200)).toEqual(joined);

    const me = await t.http.get('/v1/me').set(mike.auth).expect(200);

    expect(me.body.memberships).toEqual([joined]);
    await t.http.get('/v1/companies/current').set(as(mike)).expect(200);

    const notice = await waitFor(async () => {
      const res = await t.http.get('/v1/notifications').set(headers).expect(200);

      return (res.body as { items: { type: string; title: string }[] }).items[0];
    });

    expect(notice).toMatchObject({
      type: 'member.joined',
      title: `${emailOf(mike)} joined your team`,
    });

    // One link, one person.
    const other = newUser();

    expect((await answer(other, 'accept', { token: tokenOf(created) }, 410)).code).toBe(
      'invite_accepted',
    );
    await t.http.get(`/v1/public/invitations/${tokenOf(created)}`).expect(410);
  });

  it('finds an invite by verified email without the link, but never by an unverified one', async () => {
    const mike = newUser();
    const created = await invite(emailOf(mike));
    const impostor = {
      ...newUser(),
      auth: { Authorization: `Bearer dev:${newUser().uid}:${emailOf(mike)}:unverified` },
    };

    expect((await t.http.get('/v1/me/invitations').set(impostor.auth).expect(200)).body).toEqual(
      [],
    );
    await answer(impostor, 'accept', { invitationId: created.id }, 404);
    await answer(newUser(), 'accept', { invitationId: created.id }, 404);
    await answer(mike, 'accept', {}, 422);

    const mine = await t.http.get('/v1/me/invitations').set(mike.auth).expect(200);

    expect(mine.body).toMatchObject([{ id: created.id, companyName: 'Glow Co' }]);
    await answer(mike, 'accept', { invitationId: created.id }, 200);
    expect((await t.http.get('/v1/me/invitations').set(mike.auth).expect(200)).body).toEqual([]);
  });

  it('refuses forged tokens, members, double invites and inviting an owner', async () => {
    const mike = newUser();
    const created = await invite(emailOf(mike));

    await t.http.get(`/v1/public/invitations/${tokenOf(created).slice(0, -2)}xx`).expect(404);
    await answer(mike, 'accept', { token: 'nonsense' }, 404);

    expect(await invite(emailOf(mike), 'admin', 409)).toMatchObject({
      code: 'invite_exists',
      inviteId: created.id,
    });
    expect(await invite(emailOf(owner), 'admin', 409)).toMatchObject({ code: 'already_member' });
    await invite(emailOf(newUser()), 'owner', 422);
    // The owner opening the link themself changes nothing.
    expect((await answer(owner, 'accept', { token: tokenOf(created) }, 409)).code).toBe(
      'already_member',
    );
  });

  it('cancels, declines, expires and resends', async () => {
    const mike = newUser();
    const cancelled = await invite(emailOf(mike));

    await t.http
      .post(`/v1/companies/current/invites/${cancelled.id}/revoke`)
      .set(headers)
      .expect(204);
    expect((await answer(mike, 'accept', { token: tokenOf(cancelled) }, 410)).code).toBe(
      'invite_revoked',
    );

    const declined = await invite(emailOf(mike));

    await answer(mike, 'decline', { token: tokenOf(declined) }, 204);
    expect((await answer(mike, 'accept', { token: tokenOf(declined) }, 410)).code).toBe(
      'invite_declined',
    );
    await t.http
      .post(`/v1/companies/current/invites/${declined.id}/resend`)
      .set(headers)
      .expect(404);

    const late = await invite(emailOf(mike));

    await expire(late.id);
    expect((await answer(mike, 'accept', { token: tokenOf(late) }, 410)).code).toBe(
      'invite_expired',
    );
    expect((await seats()).invited).toBe(0);

    const resent = await t.http
      .post(`/v1/companies/current/invites/${late.id}/resend`)
      .set(headers)
      .expect(200);

    expect(resent.body).toMatchObject({ id: late.id, status: 'pending' });
    await expire(late.id);
    // Inviting the address again replaces an expired invite.
    const again = await invite(emailOf(mike), 'sales');

    await answer(mike, 'accept', { token: tokenOf(again) }, 200);
    expect((await t.http.get('/v1/companies/current/invites').set(headers)).body).toEqual([]);

    const history = await t.http.get('/v1/audit-events').set(headers).expect(200);
    const actions = (history.body as { items: { action: string }[] }).items.map((e) => e.action);

    expect(actions).toEqual(
      expect.arrayContaining([
        'invite.created',
        'invite.revoked',
        'invite.declined',
        'invite.resent',
        'member.joined',
      ]),
    );
  });

  it("holds the plan's seats for open invites, and refuses past them", async () => {
    await limitSeats(3);
    const [mike, ann, zoe] = [newUser(), newUser(), newUser()];

    // Two seats left and three invites at once: the last one can't slip through.
    const results = await Promise.all(
      [mike, ann, zoe].map((user) =>
        t.http
          .post('/v1/companies/current/invites')
          .set(headers)
          .send({ email: emailOf(user), role: 'sales' }),
      ),
    );

    expect(results.map((res) => res.status).sort((a, b) => a - b)).toEqual([201, 201, 402]);
    expect(results.find((res) => res.status === 402)!.body).toMatchObject({
      code: 'plan_limit_reached',
      metric: 'seat',
      limit: 3,
      used: 1,
      invited: 2,
    });
    expect(await seats()).toEqual({ used: 1, invited: 2, limit: 3 });

    // The plan shrank meanwhile: an open invite can't push the team past it.
    const open = results.find((res) => res.status === 201)!.body as Invite;

    await limitSeats(1);
    expect((await answer(newUser(), 'accept', { token: tokenOf(open) }, 402)).code).toBe(
      'plan_limit_reached',
    );
    await limitSeats(2);
    await answer(newUser(), 'accept', { token: tokenOf(open) }, 200);
    expect(await seats()).toMatchObject({ used: 2, invited: 1 });
  });

  it('refuses invites once the subscription has ended, and joining a suspended or closed company', async () => {
    const created = await invite(emailOf(newUser()));

    await t.db.system((tx) =>
      tx.update(companies).set({ suspendedAt: new Date() }).where(eq(companies.id, companyId)),
    );
    expect((await answer(newUser(), 'accept', { token: tokenOf(created) }, 403)).code).toBe(
      'company_suspended',
    );
    await t.db.system((tx) =>
      tx
        .update(companies)
        .set({ suspendedAt: null, deletedAt: new Date() })
        .where(eq(companies.id, companyId)),
    );
    await answer(newUser(), 'accept', { token: tokenOf(created) }, 404);
    await t.http.get(`/v1/public/invitations/${tokenOf(created)}`).expect(404);
    await t.db.system(async (tx) => {
      await tx.update(companies).set({ deletedAt: null }).where(eq(companies.id, companyId));
      await tx
        .update(companySubscriptions)
        .set({ status: 'canceled' })
        .where(eq(companySubscriptions.companyId, companyId));
    });
    expect(await invite(emailOf(newUser()), 'sales', 402)).toMatchObject({
      code: 'subscription_inactive',
    });
  });

  it('lets only owners and admins invite, and never serves the invite email to others', async () => {
    const viewer = newUser();

    await addMember(t, companyId, viewer, 'viewer');
    await t.http.get('/v1/companies/current/invites').set(as(viewer)).expect(403);
    await t.http
      .post('/v1/companies/current/invites')
      .set(as(viewer))
      .send({ email: 'a@example.com', role: 'admin' })
      .expect(403);

    const created = await invite(emailOf(newUser()), 'admin');
    const [message] = await t.db.system((tx) =>
      tx.select().from(messages).where(eq(messages.inviteId, created.id)),
    );

    await t.http.get(`/v1/messages/${message!.id}`).set(as(viewer)).expect(404);
  });

  it('changes roles, with owners managed only by owners', async () => {
    const admin = newUser();
    const sales = newUser();

    await addMember(t, companyId, admin, 'admin');
    await addMember(t, companyId, sales, 'sales');
    const path = async (user: TestUser) => `/v1/companies/current/members/${await userId(t, user)}`;
    const salesPath = await path(sales);

    const changed = await t.http
      .patch(salesPath)
      .set(as(admin))
      .send({ role: 'designer', version: 1 })
      .expect(200);

    expect(changed.body).toMatchObject({ role: 'designer', version: 2 });
    const stale = await t.http
      .patch(salesPath)
      .set(headers)
      .send({ role: 'viewer', version: 1 })
      .expect(409);

    expect(stale.body.code).toBe('version_conflict');

    for (const request of [
      t.http.patch(salesPath).set(as(admin)).send({ role: 'owner', version: 2 }),
      t.http
        .patch(await path(owner))
        .set(as(admin))
        .send({ role: 'viewer', version: 1 }),
      t.http.delete(await path(owner)).set(as(admin)),
    ]) {
      expect((await request.expect(403)).body.code).toBe('owner_required');
    }

    await t.http.patch(salesPath).set(as(sales)).send({ role: 'admin', version: 2 }).expect(403);
    await t.http
      .delete(await path(newUser()))
      .set(headers)
      .expect(404);
  });

  it('removes a member at once, and brings them back with the new role', async () => {
    const mike = newUser();

    await addMember(t, companyId, mike, 'designer');
    await t.http
      .delete(`/v1/companies/current/members/${await userId(t, mike)}`)
      .set(headers)
      .expect(204);
    await t.http.get('/v1/companies/current').set(as(mike)).expect(403);
    expect((await seats()).used).toBe(1);

    const back = await invite(emailOf(mike), 'viewer');

    await answer(mike, 'accept', { token: tokenOf(back) }, 200);
    const me = await t.http.get('/v1/me').set(mike.auth).expect(200);

    expect(me.body.memberships).toMatchObject([{ companyId, role: 'viewer' }]);
    expect(await memberVersion(mike)).toBe(3);
  });

  it('always keeps an owner, even when two step down at once', async () => {
    expect(
      (await t.http.post('/v1/companies/current/leave').set(headers).expect(409)).body.code,
    ).toBe('last_owner');

    const partner = newUser();

    await addMember(t, companyId, partner, 'owner');
    const results = await Promise.all(
      [owner, partner].map((user) => t.http.post('/v1/companies/current/leave').set(as(user))),
    );

    expect(results.map((res) => res.status).sort((a, b) => a - b)).toEqual([204, 409]);
  });

  it("stops telling someone who left about the company's work", async () => {
    const admin = newUser();

    await addMember(t, companyId, admin, 'admin');
    const adminId = await userId(t, admin);
    const mike = newUser();
    const res = await t.http
      .post('/v1/companies/current/invites')
      .set(as(admin))
      .send({ email: emailOf(mike), role: 'sales' })
      .expect(201);

    await t.http.post('/v1/companies/current/leave').set(as(admin)).expect(204);
    await answer(mike, 'accept', { token: tokenOf(res.body as Invite) }, 200);

    const delivery = await waitFor(async () => {
      const { rows } = await t.db.system((tx) =>
        tx.execute<{ status: string; result: Record<string, unknown> }>(
          `SELECT status, result FROM jobs WHERE company_id = '${companyId}'
             AND type = 'event.deliver' AND status = 'succeeded'
             AND payload->>'subscriber' = 'MemberJoinedNotifier'`,
        ),
      );

      return rows[0];
    });

    expect(JSON.stringify(delivery.result)).toContain('"notificationId":null');
    const { rows } = await t.db.system((tx) =>
      tx.execute(`SELECT 1 FROM notifications WHERE user_id = '${adminId}'`),
    );

    expect(rows).toEqual([]);
  });

  it('keeps one unanswered invite per address in the database itself', async () => {
    const created = await invite(emailOf(newUser()));
    const [row] = await t.db.system((tx) =>
      tx
        .select()
        .from(companyInvites)
        .where(and(eq(companyInvites.id, created.id), eq(companyInvites.companyId, companyId))),
    );

    await expect(
      asOwnerRole((tx) => tx.insert(companyInvites).values({ ...row!, id: newId() })),
    ).rejects.toThrow();
  });
});
