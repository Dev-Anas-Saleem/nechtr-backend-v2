import { addMember, createCompany, createTestApp, newUser, type TestApp } from './helpers.js';

describe('company settings', () => {
  let t: TestApp;
  let headers: Record<string, string>;
  let companyId: string;

  beforeAll(async () => {
    t = await createTestApp();
    const owner = newUser();

    companyId = await createCompany(t, owner);
    headers = { ...owner.auth, 'X-Company-Id': companyId };
  });
  afterAll(() => t.close());

  it('answers with defaults, then saves, versions and audits pricing', async () => {
    const defaults = await t.http.get('/v1/companies/current/settings').set(headers).expect(200);

    expect(defaults.body).toMatchObject({
      currency: 'USD',
      laborRateCents: 0,
      markupPercent: 0,
      proposalValidDays: 30,
      businessHours: [],
      logoUrl: null,
      version: 0,
    });

    const saved = await t.http
      .patch('/v1/companies/current/settings')
      .set(headers)
      .send({
        version: 0,
        laborRateCents: 8500,
        markupPercent: 35,
        taxRatePercent: 8.25,
        depositPercent: 50,
        proposalTerms: 'Prices good for 30 days.',
        businessHours: [{ day: 'mon', open: '08:00', close: '17:00' }],
        website: 'https://glow.example',
      })
      .expect(200);

    expect(saved.body).toMatchObject({
      laborRateCents: 8500,
      markupPercent: 35,
      taxRatePercent: 8.25,
      depositPercent: 50,
      version: 1,
    });

    const again = await t.http
      .patch('/v1/companies/current/settings')
      .set(headers)
      .send({ version: 1, markupPercent: 40, proposalTerms: null })
      .expect(200);

    expect(again.body).toMatchObject({ markupPercent: 40, laborRateCents: 8500, version: 2 });
    expect(again.body.proposalTerms).toBeNull();

    const stale = await t.http
      .patch('/v1/companies/current/settings')
      .set(headers)
      .send({ version: 1, markupPercent: 10 })
      .expect(409);

    expect(stale.body.code).toBe('version_conflict');

    const history = await t.http
      .get(`/v1/audit-events?targetType=company&targetId=${companyId}`)
      .set(headers)
      .expect(200);
    const change = history.body.items.find(
      (e: { action: string; changes: Record<string, unknown> }) =>
        e.action === 'company.settings_updated' && 'markupPercent' in e.changes,
    );

    expect(change.changes.markupPercent).toEqual({ from: 35, to: 40 });
  });

  it('rejects bad values', async () => {
    for (const body of [
      { version: 2, taxRatePercent: 120 },
      { version: 2, currency: 'dollars' },
      { version: 2, timezone: 'Mars/Olympus' },
      { version: 2, businessHours: [{ day: 'mon', open: '8am', close: '17:00' }] },
      { version: 2, markupPercent: 1.234 },
    ]) {
      const res = await t.http
        .patch('/v1/companies/current/settings')
        .set(headers)
        .send(body)
        .expect(422);

      expect(res.body.code).toBe('validation_failed');
    }
  });

  it('uploads a logo with a presigned URL and serves it back', async () => {
    const start = await t.http
      .post('/v1/companies/current/logo/uploads')
      .set(headers)
      .send({ contentType: 'image/png', byteSize: 2000 })
      .expect(201);
    const key = new URL(start.body.upload.url).pathname.slice(1);

    expect(key).toBe(`companies/${companyId}/branding/logo-${start.body.uploadId}.png`);

    const early = await t.http
      .post('/v1/companies/current/logo/complete')
      .set(headers)
      .send({ uploadId: start.body.uploadId, contentType: 'image/png' })
      .expect(409);

    expect(early.body.code).toBe('upload_missing');

    t.storage.simulateUpload(key, 2000, 'image/png');
    const done = await t.http
      .post('/v1/companies/current/logo/complete')
      .set(headers)
      .send({ uploadId: start.body.uploadId, contentType: 'image/png' })
      .expect(200);

    expect(done.body.logoUrl).toContain(key);
  });

  it('lets every member read settings but only admins change them', async () => {
    const installer = newUser();
    const designer = newUser();

    await addMember(t, companyId, installer, 'installer');
    await addMember(t, companyId, designer, 'designer');
    const as = (user: typeof installer) => ({ ...user.auth, 'X-Company-Id': companyId });

    await t.http.get('/v1/companies/current/settings').set(as(installer)).expect(200);
    await t.http
      .patch('/v1/companies/current/settings')
      .set(as(designer))
      .send({ version: 2, markupPercent: 0 })
      .expect(403);
  });

  it("keeps each company's settings to itself", async () => {
    const other = newUser();
    const otherCompany = await createCompany(t, other);
    const res = await t.http
      .get('/v1/companies/current/settings')
      .set({ ...other.auth, 'X-Company-Id': otherCompany })
      .expect(200);

    expect(res.body).toMatchObject({ laborRateCents: 0, version: 0 });
  });
});
