import { eq } from 'drizzle-orm';

import { RateLimiter } from '../src/common/rate-limiter.js';
import { clientLinks, documents } from '../src/database/schema/index.js';
import {
  addMember,
  createCompany,
  createTestApp,
  newUser,
  waitFor,
  type TestApp,
} from './helpers.js';

describe('client links, email and SMS', () => {
  let t: TestApp;
  let headers: Record<string, string>;
  let companyId: string;
  let customerId: string;
  let documentId: string;

  beforeAll(async () => {
    t = await createTestApp({ worker: true });
    const owner = newUser();

    companyId = await createCompany(t, owner, 'Glow Landscape Lighting');
    headers = { ...owner.auth, 'X-Company-Id': companyId };

    const customer = await t.http
      .post('/v1/customers')
      .set(headers)
      .send({
        name: 'Pat Johnson',
        email: 'pat@example.com',
        phone: '(512) 555-0100',
        property: { addressLine1: '12 Oak Lane' },
      })
      .expect(201);

    customerId = customer.body.id;

    const project = await t.http
      .post('/v1/projects')
      .set(headers)
      .send({ name: 'Johnson residence', propertyId: customer.body.properties[0].id })
      .expect(201);

    await t.http
      .patch('/v1/companies/current/settings')
      .set(headers)
      .send({ version: 0, contactEmail: 'office@glow.example' })
      .expect(200);

    const requested = await t.http
      .post(`/v1/projects/${project.body.id}/documents`)
      .set(headers)
      .send({ kind: 'project_summary' })
      .expect(202);

    documentId = requested.body.document.id;
    await waitFor(async () => {
      const res = await t.http.get(`/v1/documents/${documentId}`).set(headers);

      return res.body.status === 'ready' ? true : undefined;
    });
  });
  afterAll(() => t.close());

  function tokenOf(url: string): string {
    return url.split('/').pop()!;
  }

  it('emails the client a secure link, and tells the sender when they open it', async () => {
    const sent = await t.http
      .post(`/v1/documents/${documentId}/send`)
      .set(headers)
      .send({ note: 'Great meeting you tonight!' })
      .expect(201);

    expect(sent.body.message).toMatchObject({
      channel: 'email',
      recipient: 'pat@example.com',
      status: 'queued',
      customerId,
    });
    expect(sent.body.link.url).toMatch(/\/v1\/public\/links\/[\w-]{22}\.[\w-]{43}$/);

    const email = await waitFor(async () =>
      t.email.sent.find((message) => message.text.includes(sent.body.link.url)),
    );

    expect(email).toMatchObject({
      to: 'pat@example.com',
      fromName: 'Glow Landscape Lighting',
      replyTo: 'office@glow.example',
      subject: 'Lighting design: Johnson residence from Glow Landscape Lighting',
    });
    expect(email.text).toContain('Great meeting you tonight!');

    const message = await waitFor(async () => {
      const res = await t.http.get(`/v1/messages/${sent.body.message.id}`).set(headers);

      return res.body.status === 'sent' ? res.body : undefined;
    });

    expect(message.sentAt).toEqual(expect.any(String));

    // The homeowner opens it: no sign-in.
    const token = tokenOf(sent.body.link.url);
    const opened = await t.http
      .get(`/v1/public/links/${token}`)
      .set('Accept', 'application/json')
      .expect(200);

    expect(opened.body).toMatchObject({
      company: { name: 'Glow Landscape Lighting', contactEmail: 'office@glow.example' },
      document: { title: 'Lighting design: Johnson residence', kind: 'project_summary' },
      clientName: 'Pat Johnson',
    });
    expect(opened.body.document.downloadUrl).toContain(`/documents/${documentId}.pdf`);

    // A browser goes straight to the PDF.
    const browser = await t.http
      .get(`/v1/public/links/${token}`)
      .set('Accept', 'text/html,application/xhtml+xml')
      .expect(302);

    expect(browser.headers.location).toContain(`/documents/${documentId}.pdf`);

    const links = await t.http.get(`/v1/documents/${documentId}/links`).set(headers).expect(200);

    expect(links.body[0]).toMatchObject({ viewCount: 2, url: sent.body.link.url });

    const notification = await waitFor(async () => {
      const res = await t.http.get('/v1/notifications').set(headers);

      return res.body.items.find((n: { type: string }) => n.type === 'client_link.viewed');
    });

    expect(notification).toMatchObject({
      title: 'Pat Johnson opened your link',
      data: { linkId: sent.body.link.id, documentId },
    });

    const history = await t.http
      .get(`/v1/audit-events?targetType=client_link&targetId=${sent.body.link.id}`)
      .set(headers)
      .expect(200);

    // Only the first view is audited.
    expect(history.body.items.map((e: { action: string }) => e.action)).toEqual([
      'client_link.viewed',
    ]);
  });

  it('texts the client in E.164, or only makes a link', async () => {
    const sent = await t.http
      .post(`/v1/documents/${documentId}/send`)
      .set(headers)
      .send({ channel: 'sms' })
      .expect(201);

    expect(sent.body.message.recipient).toBe('+15125550100');

    const text = await waitFor(async () =>
      t.sms.sent.find((message) => message.text.includes(sent.body.link.url)),
    );

    expect(text.text).toMatch(/^Glow Landscape Lighting: "Lighting design: Johnson residence"/);

    const linkOnly = await t.http
      .post(`/v1/documents/${documentId}/send`)
      .set(headers)
      .send({ channel: 'link', expiresInDays: 1 })
      .expect(201);

    expect(linkOnly.body.message).toBeNull();
    expect(linkOnly.body.job).toBeNull();

    const bad = await t.http
      .post(`/v1/documents/${documentId}/send`)
      .set(headers)
      .send({ channel: 'sms', to: '555-0100' })
      .expect(422);

    expect(bad.body.code).toBe('invalid_phone');
  });

  it('refuses tampered, revoked and expired links', async () => {
    const sent = await t.http
      .post(`/v1/documents/${documentId}/send`)
      .set(headers)
      .send({ channel: 'link' })
      .expect(201);
    const token = tokenOf(sent.body.link.url);
    const [id, sig] = token.split('.') as [string, string];

    await t.http
      .get(`/v1/public/links/${id}.${sig[0] === 'A' ? 'B' : 'A'}${sig.slice(1)}`)
      .expect(404);
    await t.http.get('/v1/public/links/not-a-token').expect(404);

    await t.http.post(`/v1/client-links/${sent.body.link.id}/revoke`).set(headers).expect(200);
    const revoked = await t.http.get(`/v1/public/links/${token}/document`).expect(410);

    expect(revoked.body.code).toBe('link_revoked');

    const other = await t.http
      .post(`/v1/documents/${documentId}/send`)
      .set(headers)
      .send({ channel: 'link' })
      .expect(201);

    await t.db.system((tx) =>
      tx
        .update(clientLinks)
        .set({ expiresAt: new Date(Date.now() - 1000) })
        .where(eq(clientLinks.id, other.body.link.id)),
    );
    const expired = await t.http
      .get(`/v1/public/links/${tokenOf(other.body.link.url)}`)
      .expect(410);

    expect(expired.body.code).toBe('link_expired');
  });

  it('refuses to send a document that is not ready', async () => {
    const [ready] = await t.db.system((tx) =>
      tx.select().from(documents).where(eq(documents.id, documentId)),
    );
    const pendingId = crypto.randomUUID();

    await t.db.system((tx) =>
      tx.insert(documents).values({
        ...ready!,
        id: pendingId,
        status: 'pending',
        jobId: null,
        storageKey: `companies/${companyId}/documents/${pendingId}.pdf`,
      }),
    );
    const res = await t.http
      .post(`/v1/documents/${pendingId}/send`)
      .set(headers)
      .send({})
      .expect(409);

    expect(res.body.code).toBe('document_not_ready');
  });

  it('lets sales send, not viewers, and hides links from other companies', async () => {
    const viewer = newUser();

    await addMember(t, companyId, viewer, 'viewer');
    await t.http
      .post(`/v1/documents/${documentId}/send`)
      .set({ ...viewer.auth, 'X-Company-Id': companyId })
      .send({ channel: 'link' })
      .expect(403);

    const mallory = newUser();
    const malloryCompany = await createCompany(t, mallory);

    await t.http
      .get(`/v1/documents/${documentId}/links`)
      .set({ ...mallory.auth, 'X-Company-Id': malloryCompany })
      .expect(404);
  });

  it('rate limits by key', async () => {
    const limiter = t.app.get(RateLimiter);
    const key = `test:${crypto.randomUUID()}`;

    await limiter.hit(key, 2);
    await limiter.hit(key, 2);
    await expect(limiter.hit(key, 2)).rejects.toMatchObject({ code: 'rate_limited' });
  });
});
