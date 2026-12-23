import { eq, inArray, ne, sql } from 'drizzle-orm';

import { newId } from '../src/common/ids.js';
import {
  accountDeletions,
  aiPermissions,
  auditEvents,
  companies,
  companyClosures,
  companyInvites,
  companyMemberships,
  companySubscriptions,
  deviceTokens,
  jobs,
  leadSources,
  messages,
  notifications,
  users,
  videoPresenters,
} from '../src/database/schema/index.js';
import { AccountDeletionWorker } from '../src/modules/accounts/account-deletion.worker.js';
import { signDeletionToken } from '../src/modules/accounts/deletion-token.js';
import { SignInAccounts } from '../src/modules/identity/sign-in-accounts.js';
import {
  addMember,
  allowAi,
  createCompany,
  createSceneWithPhoto,
  createTestApp,
  newUser,
  setPlatformRole,
  userId,
  waitFor,
  type TestApp,
  type TestUser,
} from './helpers.js';

const emailOf = (user: TestUser) => `${user.uid}@example.com`;

describe('deleting an account', () => {
  let t: TestApp;
  let worker: AccountDeletionWorker;
  let signIns: SignInAccounts;

  beforeAll(async () => {
    t = await createTestApp({ worker: true });
    worker = t.app.get(AccountDeletionWorker, { strict: false });
    signIns = t.app.get(SignInAccounts, { strict: false });
  });
  afterAll(() => t.close());
  afterEach(() => vi.restoreAllMocks());

  const inCompany = (user: TestUser, companyId: string) => ({
    ...user.auth,
    'X-Company-Id': companyId,
  });
  const preview = (user: TestUser) => t.http.get('/v1/me/deletion').set(user.auth);
  const remove = (user: TestUser, body: object = {}) =>
    t.http
      .post('/v1/me/deletion')
      .set(user.auth)
      .send({ confirm: 'DELETE', ...body });
  const close = (companyId: string) => ({ companies: [{ companyId, action: 'close' }] });
  const mailTo = (address: string) => t.email.sent.filter((mail) => mail.to === address);

  async function closureOf(companyId: string) {
    const [row] = await t.db.system((tx) =>
      tx.select().from(companyClosures).where(eq(companyClosures.companyId, companyId)),
    );

    return row;
  }

  /** Lets a closed company's waiting time be over, then runs the worker's scan. */
  async function eraseNow(companyId: string): Promise<void> {
    await t.db.system((tx) =>
      tx
        .update(companyClosures)
        .set({ eraseAfter: new Date(Date.now() - 1000), nextAttemptAt: new Date(0) })
        .where(eq(companyClosures.companyId, companyId)),
    );
    await worker.scan();
  }

  describe('a team member', () => {
    it('is shown what happens, leaves the company, and nothing personal is left', async () => {
      const owner = newUser();
      const member = newUser();
      const companyId = await createCompany(t, owner, 'Stays Lighting');

      await addMember(t, companyId, member, 'designer');

      await allowAi(t, member);

      const id = await userId(t, member);
      const leadSourceId = newId();
      const presenterId = newId();

      await t.db.system((tx) =>
        tx.insert(deviceTokens).values({
          id: newId(),
          userId: id,
          token: `device-${id}`,
          platform: 'ios',
        }),
      );
      await t.db.tenant(
        async (tx) => {
          await tx.insert(leadSources).values({
            id: leadSourceId,
            companyId,
            name: 'Website',
            kind: 'website_form',
            defaultOwnerId: id,
          });
          await tx.insert(videoPresenters).values({
            id: presenterId,
            companyId,
            name: 'Sam Rivera',
            userId: id,
            avatarId: 'avatar-sam',
            voiceId: 'voice-sam',
          });
          await tx.insert(notifications).values({
            id: newId(),
            companyId,
            userId: id,
            type: 'test',
            title: 'Hello Sam',
            body: 'x',
          });
        },
        { companyId, userId: null },
      );

      const shown = await preview(member).expect(200);

      expect(shown.body).toMatchObject({
        email: emailOf(member),
        supportEmail: 'support@nechtr.test',
        companyEraseAfterDays: 30,
        companies: [
          { companyId, companyName: 'Stays Lighting', decisionRequired: false, possibleOwners: [] },
        ],
      });
      expect(shown.body.deleted.length).toBeGreaterThan(3);
      expect(shown.body.kept.length).toBeGreaterThan(1);

      await t.http.post('/v1/me/deletion').set(member.auth).send({}).expect(422);
      await remove(member).expect(200, /"closedCompanies":\[\]/);

      const [left] = await t.db.system((tx) => tx.select().from(users).where(eq(users.id, id)));

      expect(left).toMatchObject({ firebaseUid: `deleted:${id}`, email: null, displayName: null });

      const rows = await t.db.system(async (tx) => ({
        devices: await tx.select().from(deviceTokens).where(eq(deviceTokens.userId, id)),
        notifications: await tx.select().from(notifications).where(eq(notifications.userId, id)),
        aiPermissions: await tx.select().from(aiPermissions).where(eq(aiPermissions.userId, id)),
        memberships: await tx
          .select()
          .from(companyMemberships)
          .where(eq(companyMemberships.userId, id)),
        presenter: await tx
          .select()
          .from(videoPresenters)
          .where(eq(videoPresenters.id, presenterId)),
        source: await tx.select().from(leadSources).where(eq(leadSources.id, leadSourceId)),
        audit: await tx.select().from(auditEvents).where(eq(auditEvents.targetId, id)),
      }));

      expect(rows.devices).toEqual([]);
      expect(rows.notifications).toEqual([]);
      expect(rows.aiPermissions.length).toBeGreaterThan(0);
      expect(rows.aiPermissions.every((row) => row.withdrawnAt !== null)).toBe(true);
      expect(rows.memberships).toMatchObject([{ status: 'removed' }]);
      expect(rows.presenter).toMatchObject([
        { name: 'Deleted user', avatarId: 'deleted', voiceId: null, userId: null },
      ]);
      expect(rows.presenter[0]!.archivedAt).not.toBeNull();
      expect(rows.source).toMatchObject([{ defaultOwnerId: null }]);
      expect(rows.audit.map((event) => event.action)).toEqual(
        expect.arrayContaining(['member.left', 'account.deleted']),
      );
      expect(rows.audit.every((event) => event.actorUserId === id)).toBe(true);

      // The company carries on.
      await t.http.get('/v1/projects').set(inCompany(owner, companyId)).expect(200);
    });

    it('takes their address off invites, and cancels open ones only for a proven address', async () => {
      const owner = newUser();
      const member = newUser();
      const companyId = await createCompany(t, owner, 'Inviting Lighting');
      const headers = inCompany(owner, companyId);
      const invite = async (email: string) => {
        const res = await t.http
          .post('/v1/companies/current/invites')
          .set(headers)
          .send({ email, role: 'designer' })
          .expect(201);

        return res.body as { id: string; acceptUrl: string };
      };

      const accepted = await invite(`other-${emailOf(member)}`);

      await t.http
        .post('/v1/me/invitations/accept')
        .set(member.auth)
        .send({ token: accepted.acceptUrl.split('/').pop() })
        .expect(200);

      const other = await createCompany(t, newUser(), 'Unrelated Lighting');
      const openFor = async (email: string) => {
        const id = newId();

        await t.db.tenant(
          (tx) =>
            tx.insert(companyInvites).values({
              id,
              companyId: other,
              email,
              role: 'viewer',
              expiresAt: new Date(Date.now() + 60_000),
            }),
          { companyId: other, userId: null },
        );

        return id;
      };

      const open = await openFor(emailOf(member));
      const unrelated = await openFor(emailOf(newUser()));

      await remove(member).expect(200);

      const rows = await t.db.system((tx) =>
        tx
          .select()
          .from(companyInvites)
          .where(inArray(companyInvites.id, [accepted.id, open, unrelated])),
      );
      const byId = new Map(rows.map((row) => [row.id, row]));

      expect(byId.get(accepted.id)).toMatchObject({
        email: `deleted:${accepted.id}`,
        revokedAt: null,
      });
      expect(byId.get(open)!.email).toBe(`deleted:${open}`);
      expect(byId.get(open)!.revokedAt).not.toBeNull();
      expect(byId.get(unrelated)).toMatchObject({ revokedAt: null });
      expect(byId.get(unrelated)!.email).toContain('@example.com');

      const mails = await t.db.system((tx) =>
        tx.select().from(messages).where(eq(messages.inviteId, accepted.id)),
      );

      expect(mails.map((mail) => mail.recipient)).toEqual(['deleted']);
    });

    it('cannot come back by accident; the worker removes the sign-in, then confirms once', async () => {
      const user = newUser();

      await userId(t, user);
      await remove(user).expect(200);

      const refused = await t.http.get('/v1/me').set(user.auth).expect(401);

      expect(refused.body.code).toBe('account_deleted');

      // What earlier tests left to do, so the failure below hits this account.
      await t.db.system((tx) =>
        tx
          .update(accountDeletions)
          .set({ nextAttemptAt: new Date(Date.now() + 3_600_000) })
          .where(ne(accountDeletions.firebaseUid, user.uid)),
      );

      const deleted = vi
        .spyOn(signIns, 'delete')
        .mockRejectedValueOnce(new Error('Firebase is down'))
        .mockResolvedValue(undefined);

      await worker.scan();
      expect(mailTo(emailOf(user))).toEqual([]);

      const pending = () =>
        t.db.system((tx) =>
          tx
            .select()
            .from(accountDeletions)
            .innerJoin(users, eq(users.id, accountDeletions.userId))
            .where(eq(accountDeletions.firebaseUid, user.uid)),
        );
      const [failed] = await pending();

      expect(failed!.account_deletions).toMatchObject({
        lastError: 'Firebase is down',
        completedAt: null,
      });
      expect(failed!.account_deletions.nextAttemptAt.getTime()).toBeGreaterThan(Date.now());

      const { id } = failed!.account_deletions;

      await t.db.system((tx) =>
        tx
          .update(accountDeletions)
          .set({ nextAttemptAt: new Date(0) })
          .where(eq(accountDeletions.id, id)),
      );
      await worker.scan();
      await worker.scan();

      expect(deleted).toHaveBeenLastCalledWith(user.uid);
      expect(mailTo(emailOf(user)).map((mail) => mail.subject)).toEqual([
        'Your Nechtr account is deleted',
      ]);

      const [done] = await t.db.system((tx) =>
        tx.select().from(accountDeletions).where(eq(accountDeletions.id, id)),
      );

      expect(done).toMatchObject({
        firebaseUid: null,
        email: null,
        avatarIds: [],
        lastError: null,
      });
      expect(done!.completedAt).not.toBeNull();

      // Signing up again later is a new, empty account.
      const fresh = await t.http.get('/v1/me').set(user.auth).expect(200);

      expect(fresh.body.id).not.toBe(done!.userId);
    });
  });

  describe('the last owner', () => {
    it('must decide about the company, and only in ways that are possible', async () => {
      const owner = newUser();
      const member = newUser();
      const outsider = newUser();
      const companyId = await createCompany(t, owner, 'Decide Lighting');

      await addMember(t, companyId, member, 'sales');

      const memberId = await userId(t, member);
      const undecided = await remove(owner).expect(409);

      expect(undecided.body.code).toBe('company_decision_required');
      expect(JSON.stringify(undecided.body)).toContain(memberId);

      for (const newOwnerUserId of [await userId(t, outsider), await userId(t, owner)]) {
        const refused = await remove(owner, {
          companies: [{ companyId, action: 'transfer', newOwnerUserId }],
        }).expect(422);

        expect(refused.body.code).toBe('invalid_company_decision');
      }

      await remove(owner, { companies: [{ companyId: newId(), action: 'close' }] }).expect(422);
      await remove(owner, { companies: [{ companyId, action: 'transfer' }] }).expect(422);
      await t.http.get('/v1/projects').set(inCompany(owner, companyId)).expect(200);

      await remove(owner, {
        companies: [{ companyId, action: 'transfer', newOwnerUserId: memberId }],
      }).expect(200);

      const me = await t.http.get('/v1/me').set(member.auth).expect(200);

      expect(JSON.stringify(me.body)).toContain('"role":"owner"');
      await t.http.get('/v1/projects').set(inCompany(member, companyId)).expect(200);
    });

    it('two owners deleting at once never leave a company without one', async () => {
      const a = newUser();
      const b = newUser();
      const companyId = await createCompany(t, a, 'Race Lighting');

      await addMember(t, companyId, b, 'owner');

      const results = await Promise.all([remove(a), remove(b)]);

      expect(results.map((res) => res.status)).toEqual(expect.arrayContaining([200, 409]));
    });

    it('can close it: everything stops at once, and others are told', async () => {
      const owner = newUser();
      const member = newUser();
      const companyId = await createCompany(t, owner, 'Closing Lighting');

      await addMember(t, companyId, member, 'designer');

      const headers = inCompany(owner, companyId);
      const customer = await t.http
        .post('/v1/customers')
        .set(headers)
        .send({
          name: 'Pat Johnson',
          email: 'pat@example.com',
          property: { addressLine1: '12 Oak Lane' },
        })
        .expect(201);
      const project = await t.http
        .post('/v1/projects')
        .set(headers)
        .send({ name: 'Johnson', propertyId: customer.body.properties[0].id })
        .expect(201);
      const requested = await t.http
        .post(`/v1/projects/${project.body.id}/documents`)
        .set(headers)
        .send({ kind: 'project_summary' })
        .expect(202);
      const documentId = requested.body.document.id as string;

      await waitFor(async () => {
        const res = await t.http.get(`/v1/documents/${documentId}`).set(headers);

        return res.body.status === 'succeeded' || res.body.status === 'ready' ? true : undefined;
      });

      const link = await t.http
        .post(`/v1/documents/${documentId}/send`)
        .set(headers)
        .send({ channel: 'email' })
        .expect(201);
      const linkPath = new URL(link.body.link.url as string).pathname;
      const source = await t.http
        .post('/v1/lead-sources')
        .set(headers)
        .send({ name: 'Website', kind: 'website_form', publicForm: true })
        .expect(201);
      const formPath = new URL(source.body.formUrl as string).pathname;

      await t.http.get(linkPath).expect(200);
      await t.http.get(formPath).expect(200);
      // The subscription row is made the first time it is read.
      await t.http.get('/v1/billing/subscription').set(headers).expect(200);
      await t.db.system((tx) =>
        tx
          .update(companySubscriptions)
          .set({ stripeSubscriptionId: `sub_${companyId}`, status: 'active' })
          .where(eq(companySubscriptions.companyId, companyId)),
      );

      expect((await preview(owner).expect(200)).body.companies[0]).toMatchObject({
        decisionRequired: true,
        hasPaidSubscription: true,
      });

      const queuedJob = newId();

      await t.db.tenant(
        (tx) =>
          tx.insert(jobs).values({
            id: queuedJob,
            companyId,
            type: 'render.generate',
            queue: 'render',
            deadlineAt: new Date(Date.now() + 60_000),
          }),
        { companyId, userId: null },
      );

      const done = await remove(owner, close(companyId)).expect(200);

      expect(done.body.closedCompanies).toMatchObject([{ companyId }]);

      const blocked = await t.http
        .get('/v1/projects')
        .set(inCompany(member, companyId))
        .expect(403);

      expect(blocked.body.code).toBe('company_closed');
      expect(JSON.stringify((await t.http.get('/v1/me').set(member.auth)).body)).not.toContain(
        companyId,
      );
      await t.http.get(linkPath).expect(410);
      await t.http.get(formPath).expect(404);

      const [job] = await t.db.system((tx) => tx.select().from(jobs).where(eq(jobs.id, queuedJob)));

      expect(job!.status).toBe('cancelled');

      await worker.scan();
      await worker.scan();
      expect(t.stripe.cancelledSubscriptions).toEqual([`sub_${companyId}`]);
      expect(mailTo(emailOf(member)).map((mail) => mail.subject)).toEqual([
        'Closing Lighting was closed on Nechtr',
      ]);
      expect(mailTo(emailOf(owner))[0]!.text).toContain('Closing Lighting is closed');
      expect(await closureOf(companyId)).toMatchObject({ erasedAt: null, lastError: null });
      // Not before the waiting time is over, whoever asks.
      await expect(
        t.db.system((tx) => tx.execute(sql`SELECT erase_closed_company(${companyId})`)),
      ).rejects.toThrow();
      await t.db.system(async (tx) => {
        const [company] = await tx.select().from(companies).where(eq(companies.id, companyId));

        expect(company!.name).toBe('Closing Lighting');
      });
    });
  });

  describe('a closed company', () => {
    it('is erased completely after the waiting time, and only it', async () => {
      const owner = newUser();
      const other = newUser();
      const companyId = await createCompany(t, owner, 'Erased Lighting');
      const otherId = await createCompany(t, other, 'Other Lighting');

      await createSceneWithPhoto(t, inCompany(owner, companyId));
      await createSceneWithPhoto(t, inCompany(other, otherId));
      await t.http.get('/v1/billing/subscription').set(inCompany(owner, companyId)).expect(200);
      t.storage.simulateUpload(`companies/${companyId}/orphan.jpg`, 1, 'image/jpeg');
      await t.db.system((tx) =>
        tx
          .update(companySubscriptions)
          .set({ stripeCustomerId: `cus_${companyId}` })
          .where(eq(companySubscriptions.companyId, companyId)),
      );

      const { rows: tables } = await t.db.system((tx) =>
        tx.execute<{ name: string }>(sql`
          SELECT table_name AS name FROM information_schema.columns
          WHERE table_schema = 'public' AND column_name = 'company_id'`),
      );
      const counts = async (id: string) => {
        const found: Record<string, number> = {};

        for (const { name } of tables) {
          const { rows } = await t.db.system((tx) =>
            tx.execute<{ n: number }>(
              sql`SELECT count(*)::int AS n FROM ${sql.identifier(name)} WHERE company_id = ${id}`,
            ),
          );

          if (rows[0]!.n > 0) {
            found[name] = rows[0]!.n;
          }
        }

        return found;
      };

      const files = (id: string) =>
        [...t.storage.objects.keys()].filter((key) => key.startsWith(`companies/${id}/`)).length;

      await remove(owner, close(companyId)).expect(200);
      await worker.scan();

      const othersRows = await counts(otherId);
      const othersFiles = files(otherId);

      expect(Object.keys(await counts(companyId)).length).toBeGreaterThan(5);
      expect(files(companyId)).toBeGreaterThan(1);
      expect(othersFiles).toBeGreaterThan(0);

      // Storage fails after the rows are gone: the rest is retried and still finishes.
      vi.spyOn(t.storage, 'deletePrefix').mockRejectedValueOnce(new Error('S3 is down'));
      await eraseNow(companyId);
      expect(await closureOf(companyId)).toMatchObject({
        lastError: 'S3 is down',
        completedAt: null,
        cleanup: { stripeCustomerId: `cus_${companyId}` },
      });
      expect(files(companyId)).toBeGreaterThan(1);
      await eraseNow(companyId);

      expect(await counts(companyId)).toEqual({ company_closures: 1 });
      expect(files(companyId)).toBe(0);
      expect(t.stripe.deletedCustomers).toContain(`cus_${companyId}`);

      const closure = await closureOf(companyId);

      expect(closure).toMatchObject({ cleanup: null, lastError: null });
      expect(closure!.completedAt).not.toBeNull();

      const [shell] = await t.db.system((tx) =>
        tx.select().from(companies).where(eq(companies.id, companyId)),
      );

      expect(shell!.name).toBe('Deleted company');
      expect(await counts(otherId)).toEqual(othersRows);
      expect(files(otherId)).toBe(othersFiles);
    });

    it('can be restored by staff until then, for an owner who signed up again', async () => {
      const owner = newUser();
      const admin = newUser();
      const support = newUser();
      const companyId = await createCompany(t, owner, 'Restored Lighting');

      await setPlatformRole(t, admin, 'super_admin');
      await setPlatformRole(t, support, 'support');
      await createSceneWithPhoto(t, inCompany(owner, companyId));
      await remove(owner, close(companyId)).expect(200);
      await worker.scan();

      const list = await t.http.get('/v1/admin/company-closures').set(support.auth).expect(200);

      expect(list.body).toContainEqual(
        expect.objectContaining({ companyId, companyName: 'Restored Lighting' }),
      );

      const back = newUser();
      const ownerUserId = await userId(t, back);
      const restore = (as: TestUser) =>
        t.http
          .post(`/v1/admin/company-closures/${companyId}/restore`)
          .set(as.auth)
          .send({ ownerUserId });

      await restore(support).expect(403);
      await restore(admin).expect(204);
      await restore(admin).expect(404);

      const projects = await t.http.get('/v1/projects').set(inCompany(back, companyId)).expect(200);

      expect(projects.body.items).toHaveLength(1);
      await worker.scan();
      expect(await closureOf(companyId)).toBeUndefined();
    });
  });

  describe('the web page', () => {
    const page = '/v1/public/account-deletion';

    it('explains deletion, emails a link, and deletes from it', async () => {
      const user = newUser();
      const companyId = await createCompany(t, user, 'Web <b>Lighting</b>');
      const start = await t.http.get(page).expect(200).expect('Content-Type', /html/);

      expect(start.text).toContain('support@nechtr.test');
      expect(start.headers['content-security-policy']).toContain("default-src 'none'");

      await t.http.post(page).type('form').send({ email: 'nonsense' }).expect(422);

      const unknown = await t.http
        .post(page)
        .type('form')
        .send({ email: `nobody-${newId()}@example.com` })
        .expect(200);
      const known = await t.http
        .post(page)
        .type('form')
        .send({ email: emailOf(user).toUpperCase() })
        .expect(200);
      const withoutNonce = (html: string) => html.replace(/nonce="[^"]+"/, '');

      // The answer doesn't tell whether there is an account.
      expect(withoutNonce(known.text)).toBe(withoutNonce(unknown.text));

      const [mail] = await waitFor(async () => {
        const found = mailTo(emailOf(user));

        return found.length > 0 ? found : undefined;
      });
      const link = new URL(/https?:\S+/.exec(mail!.text)![0]).pathname;

      const review = await t.http.get(link).expect(200);

      expect(review.text).toContain('Web &lt;b&gt;Lighting&lt;/b&gt;');
      expect(review.text).not.toContain('<b>Lighting');
      // Opening the link (a mail scanner does too) deletes nothing.
      await t.http.get('/v1/me').set(user.auth).expect(200);

      const undecided = await t.http.post(link).type('form').send({}).expect(409);

      expect(undecided.text).toContain('role="alert"');

      const done = await t.http
        .post(link)
        .type('form')
        .send({ [`company.${companyId}`]: 'close' })
        .expect(200);

      expect(done.text).toContain('Your account is deleted');
      await t.http.get('/v1/me').set(user.auth).expect(401);
      await t.http.get(link).expect(410);

      const [row] = await t.db.system((tx) =>
        tx.select().from(accountDeletions).where(eq(accountDeletions.firebaseUid, user.uid)),
      );

      expect(row!.source).toBe('web');
    });

    it('refuses forged and expired links, and too many requests for one address', async () => {
      const user = newUser();
      const id = await userId(t, user);
      const secret = process.env.CLIENT_LINK_SECRET ?? '';

      await t.http.get(`${page}/not-a-token`).expect(410);
      await t.http
        .post(`${page}/${signDeletionToken(id, new Date(Date.now() + 60_000), `${secret}wrong`)}`)
        .expect(410);

      const statuses: number[] = [];

      for (let i = 0; i < 4; i += 1) {
        const res = await t.http
          .post(page)
          .type('form')
          .send({ email: emailOf(user) });

        statuses.push(res.status);
      }

      expect(statuses).toEqual([200, 200, 200, 429]);
      await t.http.get('/v1/me').set(user.auth).expect(200);
    });
  });
});
