import {
  addMember,
  createCompany,
  createTestApp,
  newUser,
  setPlatformRole,
  type TestApp,
} from './helpers.js';

describe('identity, companies, RBAC and audit', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(() => t.close());

  it('rejects requests without a token as problem details', async () => {
    const res = await t.http.get('/v1/me').expect(401);

    expect(res.headers['content-type']).toContain('application/problem+json');
    expect(res.body).toMatchObject({ code: 'missing_token', status: 401 });
    expect(res.body.requestId).toBeTruthy();
  });

  it('rejects invalid tokens', async () => {
    await t.http.get('/v1/me').set('Authorization', 'Bearer nope').expect(401);
  });

  it('creates the user on first sign-in and lists their companies', async () => {
    const sara = newUser();
    const empty = await t.http.get('/v1/me').set(sara.auth).expect(200);

    expect(empty.body.memberships).toEqual([]);

    const companyId = await createCompany(t, sara, 'Glow Co');
    const me = await t.http.get('/v1/me').set(sara.auth).expect(200);

    expect(me.body.memberships).toEqual([{ companyId, companyName: 'Glow Co', role: 'owner' }]);
  });

  it('requires X-Company-Id for company routes', async () => {
    const sara = newUser();

    await createCompany(t, sara);
    const res = await t.http.get('/v1/companies/current').set(sara.auth).expect(400);

    expect(res.body.code).toBe('company_context_required');
  });

  it('refuses a company the caller does not belong to', async () => {
    const sara = newUser();
    const mallory = newUser();
    const companyId = await createCompany(t, sara);

    await createCompany(t, mallory);
    const res = await t.http
      .get('/v1/companies/current')
      .set(mallory.auth)
      .set('X-Company-Id', companyId)
      .expect(403);

    expect(res.body.code).toBe('not_a_member');
  });

  it('updates settings with optimistic concurrency and records the diff', async () => {
    const sara = newUser();
    const companyId = await createCompany(t, sara);
    const headers = { ...sara.auth, 'X-Company-Id': companyId };

    const updated = await t.http
      .patch('/v1/companies/current')
      .set(headers)
      .send({ version: 1, name: 'Glow Lighting', settings: { units: 'ft' } })
      .expect(200);

    expect(updated.body).toMatchObject({
      name: 'Glow Lighting',
      version: 2,
      settings: { units: 'ft' },
    });

    const stale = await t.http
      .patch('/v1/companies/current')
      .set(headers)
      .send({ version: 1, name: 'Other' })
      .expect(409);

    expect(stale.body.code).toBe('version_conflict');
    expect(stale.body.current.version).toBe(2);

    const history = await t.http.get('/v1/audit-events').set(headers).expect(200);

    expect(history.body.items.map((e: { action: string }) => e.action)).toEqual([
      'company.updated',
      'company.created',
    ]);
    expect(history.body.items[0].changes).toEqual({
      name: { from: 'Glow Co', to: 'Glow Lighting' },
      settings: { from: {}, to: { units: 'ft' } },
    });
    expect(history.body.items[0].actorType).toBe('user');
  });

  it('paginates audit history with a cursor', async () => {
    const sara = newUser();
    const companyId = await createCompany(t, sara);
    const headers = { ...sara.auth, 'X-Company-Id': companyId };

    for (let version = 1; version <= 3; version++) {
      await t.http
        .patch('/v1/companies/current')
        .set(headers)
        .send({ version, name: `Name ${version}` })
        .expect(200);
    }

    const first = await t.http.get('/v1/audit-events?limit=2').set(headers).expect(200);

    expect(first.body.items).toHaveLength(2);
    expect(first.body.nextCursor).toBeTruthy();
    const second = await t.http
      .get(`/v1/audit-events?limit=2&cursor=${first.body.nextCursor}`)
      .set(headers)
      .expect(200);

    expect(second.body.items).toHaveLength(2);
    expect(second.body.nextCursor).toBeNull();
    const ids = [...first.body.items, ...second.body.items].map((e: { id: string }) => e.id);

    expect(new Set(ids).size).toBe(4);
  });

  it('validates input', async () => {
    const sara = newUser();
    const res = await t.http
      .post('/v1/companies')
      .set(sara.auth)
      .send({ name: '', extra: true })
      .expect(422);

    expect(res.body.code).toBe('validation_failed');
    expect(res.body.errors.map((e: { field: string }) => e.field).sort()).toEqual([
      'extra',
      'name',
    ]);
  });

  it('enforces role permissions', async () => {
    const owner = newUser();
    const viewer = newUser();
    const companyId = await createCompany(t, owner);

    await addMember(t, companyId, viewer, 'viewer');
    const headers = { ...viewer.auth, 'X-Company-Id': companyId };

    await t.http.get('/v1/companies/current').set(headers).expect(200);
    const denied = await t.http
      .patch('/v1/companies/current')
      .set(headers)
      .send({ version: 1, name: 'x' })
      .expect(403);

    expect(denied.body.code).toBe('permission_denied');
    await t.http.get('/v1/audit-events').set(headers).expect(403);
    await t.http.get('/v1/companies/current/members').set(headers).expect(403);

    const members = await t.http
      .get('/v1/companies/current/members')
      .set({ ...owner.auth, 'X-Company-Id': companyId })
      .expect(200);

    expect(members.body.map((m: { role: string }) => m.role).sort()).toEqual(['owner', 'viewer']);
  });

  it('keeps admin routes for Nechtr staff', async () => {
    const contractor = newUser();

    await createCompany(t, contractor);
    const denied = await t.http.get('/v1/admin/companies').set(contractor.auth).expect(403);

    expect(denied.body.code).toBe('platform_role_required');

    const staff = newUser();

    await setPlatformRole(t, staff, 'support');
    const res = await t.http.get('/v1/admin/companies?limit=100').set(staff.auth).expect(200);

    expect(res.body.items.length).toBeGreaterThan(0);
  });
});
