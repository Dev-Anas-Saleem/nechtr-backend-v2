import { eq } from 'drizzle-orm';

import { auditEvents } from '../src/database/schema/index.js';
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

describe('leads', () => {
  let t: TestApp;
  let owner: TestUser;
  let headers: Record<string, string>;
  let companyId: string;
  let ownerId: string;

  beforeAll(async () => {
    t = await createTestApp({ worker: true });
    owner = newUser();
    companyId = await createCompany(t, owner, 'Glow Landscape Lighting');
    headers = { ...owner.auth, 'X-Company-Id': companyId };
    ownerId = await userId(t, owner);
  });
  afterAll(() => t.close());

  it('adds a lead by hand, owned by whoever took it, and moves it through the pipeline', async () => {
    const created = await t.http
      .post('/v1/leads')
      .set(headers)
      .send({
        name: 'Pat Johnson',
        phone: '(512) 555-0100',
        addressLine1: '12 Oak Lane',
        city: 'Austin',
        region: 'TX',
        message: 'Uplights on the oak, path lights to the door',
      })
      .expect(201);

    expect(created.body).toMatchObject({
      status: 'new',
      ownerId,
      formattedAddress: '12 Oak Lane, Austin, TX',
      sourceId: null,
    });

    const contacted = await t.http
      .patch(`/v1/leads/${created.body.id}`)
      .set(headers)
      .send({ version: 1, status: 'contacted', notes: 'Called, wants a night demo' })
      .expect(200);

    expect(contacted.body).toMatchObject({ status: 'contacted', version: 2 });

    // A stale version is refused.
    await t.http
      .patch(`/v1/leads/${created.body.id}`)
      .set(headers)
      .send({ version: 1, status: 'lost' })
      .expect(409);

    const lost = await t.http
      .patch(`/v1/leads/${created.body.id}`)
      .set(headers)
      .send({ version: 2, status: 'lost', lostReason: 'Went with a cheaper quote' })
      .expect(200);

    expect(lost.body).toMatchObject({ status: 'lost', lostReason: 'Went with a cheaper quote' });

    // Converted only comes from convert.
    await t.http
      .patch(`/v1/leads/${created.body.id}`)
      .set(headers)
      .send({ version: 3, status: 'converted' })
      .expect(422);

    const pipeline = await t.http.get('/v1/leads/pipeline').set(headers).expect(200);

    expect(pipeline.body.counts).toMatchObject({ lost: 1 });

    const filtered = await t.http.get('/v1/leads?status=lost&q=johnson').set(headers).expect(200);

    expect(filtered.body.items.map((lead: { id: string }) => lead.id)).toEqual([created.body.id]);

    const history = await t.db.system((tx) =>
      tx.select().from(auditEvents).where(eq(auditEvents.targetId, created.body.id)),
    );

    expect(history.map((event) => event.action).sort()).toEqual([
      'lead.created',
      'lead.status_changed',
      'lead.status_changed',
    ]);
  });

  it('refuses an owner who is not on the team', async () => {
    const stranger = newUser();
    const strangerId = await userId(t, stranger);
    const res = await t.http
      .post('/v1/leads')
      .set(headers)
      .send({ name: 'Sam', ownerId: strangerId })
      .expect(422);

    expect(res.body.code).toBe('not_a_member');
  });

  it('converts a lead into a client, a property and a project in one step', async () => {
    const lead = await t.http
      .post('/v1/leads')
      .set(headers)
      .send({
        name: 'Alex Rivera',
        email: 'alex@example.com',
        addressLine1: '400 Lake Dr',
        city: 'Austin',
        postalCode: '78703',
      })
      .expect(201);
    const converted = await t.http
      .post(`/v1/leads/${lead.body.id}/convert`)
      .set(headers)
      .send({ version: 1 })
      .expect(200);

    expect(converted.body.lead).toMatchObject({ status: 'converted' });
    expect(converted.body.lead.convertedAt).toBeTruthy();

    const customer = await t.http
      .get(`/v1/customers/${converted.body.customerId}`)
      .set(headers)
      .expect(200);

    expect(customer.body).toMatchObject({ name: 'Alex Rivera', email: 'alex@example.com' });
    expect(customer.body.properties).toEqual([
      expect.objectContaining({ id: converted.body.propertyId, addressLine1: '400 Lake Dr' }),
    ]);

    const project = await t.http
      .get(`/v1/projects/${converted.body.projectId}`)
      .set(headers)
      .expect(200);

    expect(project.body).toMatchObject({
      name: 'Alex Rivera lighting',
      stage: 'design',
      propertyId: converted.body.propertyId,
    });

    // Converting twice says what it already became.
    const again = await t.http
      .post(`/v1/leads/${lead.body.id}/convert`)
      .set(headers)
      .send({ version: 2 })
      .expect(409);

    expect(again.body).toMatchObject({
      code: 'lead_already_converted',
      customerId: converted.body.customerId,
    });
  });

  it('converts onto a client you already have', async () => {
    const customer = await t.http
      .post('/v1/customers')
      .set(headers)
      .send({ name: 'Jordan Lee', property: { addressLine1: '9 Elm St' } })
      .expect(201);
    const other = await t.http
      .post('/v1/customers')
      .set(headers)
      .send({ name: 'Someone else', property: { addressLine1: '1 Other Rd' } })
      .expect(201);
    const lead = await t.http
      .post('/v1/leads')
      .set(headers)
      .send({ name: 'Jordan Lee', phone: '5125550111' })
      .expect(201);

    const wrong = await t.http
      .post(`/v1/leads/${lead.body.id}/convert`)
      .set(headers)
      .send({
        version: 1,
        customerId: customer.body.id,
        propertyId: other.body.properties[0].id,
      })
      .expect(422);

    expect(wrong.body.code).toBe('property_not_of_customer');

    const converted = await t.http
      .post(`/v1/leads/${lead.body.id}/convert`)
      .set(headers)
      .send({
        version: 1,
        customerId: customer.body.id,
        propertyId: customer.body.properties[0].id,
        projectName: 'Backyard add-on',
        stage: 'lead',
      })
      .expect(200);

    expect(converted.body).toMatchObject({
      customerId: customer.body.id,
      propertyId: customer.body.properties[0].id,
    });

    const project = await t.http
      .get(`/v1/projects/${converted.body.projectId}`)
      .set(headers)
      .expect(200);

    expect(project.body).toMatchObject({ name: 'Backyard add-on', stage: 'lead' });
  });

  it('lets sales convert without a project, but not make one', async () => {
    const seller = newUser();

    await addMember(t, companyId, seller, 'sales');

    const salesHeaders = { ...seller.auth, 'X-Company-Id': companyId };
    const lead = await t.http
      .post('/v1/leads')
      .set(salesHeaders)
      .send({ name: 'Casey Park', email: 'casey@example.com' })
      .expect(201);

    await t.http
      .post(`/v1/leads/${lead.body.id}/convert`)
      .set(salesHeaders)
      .send({ version: 1 })
      .expect(403);

    const converted = await t.http
      .post(`/v1/leads/${lead.body.id}/convert`)
      .set(salesHeaders)
      .send({ version: 1, createProject: false })
      .expect(200);

    // No address and no project: just the client.
    expect(converted.body).toMatchObject({ propertyId: null, projectId: null });

    // Sales can't delete leads; installers can't see them.
    await t.http.delete(`/v1/leads/${lead.body.id}`).set(salesHeaders).expect(403);

    const crew = newUser();

    await addMember(t, companyId, crew, 'installer');
    await t.http
      .get('/v1/leads')
      .set({ ...crew.auth, 'X-Company-Id': companyId })
      .expect(403);
  });

  describe('website form', () => {
    let formUrl: string;
    let sourceId: string;
    let seller: TestUser;
    let sellerId: string;

    beforeAll(async () => {
      seller = newUser();
      await addMember(t, companyId, seller, 'sales');
      sellerId = await userId(t, seller);

      const source = await t.http
        .post('/v1/lead-sources')
        .set(headers)
        .send({
          name: 'Website form',
          kind: 'website_form',
          publicForm: true,
          thankYouUrl: 'https://glow.example/thanks',
          defaultOwnerId: sellerId,
        })
        .expect(201);

      sourceId = source.body.id;
      formUrl = new URL(source.body.formUrl).pathname;
    });

    function formPath(): string {
      return formUrl;
    }

    it('takes a JSON post, gives it to the source owner and tells them', async () => {
      expect(formPath()).toMatch(/^\/v1\/public\/lead-forms\/[\w-]{20,}$/);

      await t.http
        .post(formPath())
        .send({
          name: 'Morgan Diaz',
          email: 'Morgan@Example.com',
          phone: '512 555 0199',
          city: 'Round Rock',
          message: 'Christmas lights and the front walk',
        })
        .expect(202, { received: true });

      const list = await t.http.get(`/v1/leads?sourceId=${sourceId}`).set(headers).expect(200);
      const lead = list.body.items[0];

      expect(lead).toMatchObject({
        name: 'Morgan Diaz',
        email: 'morgan@example.com',
        status: 'new',
        ownerId: sellerId,
        sourceName: 'Website form',
      });

      const sellerHeaders = { ...seller.auth, 'X-Company-Id': companyId };
      const notification = await waitFor(async () => {
        const res = await t.http.get('/v1/notifications').set(sellerHeaders);

        return res.body.items.find((item: { type: string }) => item.type === 'lead.created');
      });

      expect(notification).toMatchObject({
        title: 'New lead: Morgan Diaz',
        data: { leadId: lead.id },
      });
    });

    it('takes a plain HTML form post and sends the browser to the thank-you page', async () => {
      const res = await t.http
        .post(formPath())
        .set('Accept', 'text/html,application/xhtml+xml')
        .type('form')
        .send({ name: 'Riley Chen', email: '', phone: '5125550123', addressLine1: '7 Pine Ct' })
        .expect(303);

      expect(res.headers.location).toBe('https://glow.example/thanks');

      const list = await t.http.get('/v1/leads?q=riley').set(headers).expect(200);

      expect(list.body.items).toEqual([
        expect.objectContaining({ name: 'Riley Chen', email: null, phone: '5125550123' }),
      ]);
    });

    it('needs a way to reach them, drops spam and repeats quietly', async () => {
      const missing = await t.http.post(formPath()).send({ name: 'No Contact' }).expect(422);

      expect(missing.body.code).toBe('contact_required');

      await t.http
        .post(formPath())
        .send({ name: 'Bot', email: 'bot@spam.example', _gotcha: 'http://spam' })
        .expect(202);
      await t.http
        .post(formPath())
        .send({ name: 'Taylor', email: 'taylor@example.com' })
        .expect(202);
      await t.http
        .post(formPath())
        .send({ name: 'Taylor', email: 'taylor@example.com' })
        .expect(202);

      const bots = await t.http.get('/v1/leads?q=bot').set(headers).expect(200);
      const taylors = await t.http.get('/v1/leads?q=taylor').set(headers).expect(200);

      expect(bots.body.items).toHaveLength(0);
      expect(taylors.body.items).toHaveLength(1);
    });

    it('serves the ready-made form in the company name, for any website to embed', async () => {
      const page = await t.http
        .get(
          `${formPath()}?page=${encodeURIComponent('https://glow.example/quote?utm_source=ads&t=1')}`,
        )
        .expect(200)
        .expect('Content-Type', /html/);

      expect(page.text).toContain('Glow Landscape Lighting');
      expect(page.text).toContain('Request a quote');
      expect(page.text).toContain('value="https://glow.example/quote?utm_source=ads"');
      expect(page.headers['x-frame-options']).toBeUndefined();
      expect(page.headers['content-security-policy']).toContain('frame-ancestors *');
      expect(page.headers['content-security-policy']).toContain(
        "form-action 'self' https://glow.example",
      );

      const script = await t.http
        .get(`${formPath()}/embed.js`)
        .expect(200)
        .expect('Content-Type', /javascript/);

      expect(script.headers['cross-origin-resource-policy']).toBe('cross-origin');
    });

    it('lets an admin change the wording and look, and put a field back to its default', async () => {
      const [before] = (await t.http.get('/v1/lead-sources').set(headers).expect(200)).body;

      expect(before.embedCode).toBe(`<script src="${before.formUrl}/embed.js" async></script>`);
      expect(before.form).toMatchObject({ heading: 'Request a quote', askAddress: true });

      const changed = await t.http
        .patch(`/v1/lead-sources/${sourceId}`)
        .set(headers)
        .send({
          version: before.version,
          form: {
            heading: 'Light up <your> yard',
            messageLabel: 'Which areas?',
            accentColor: '#1A2B4C',
            askAddress: false,
          },
        })
        .expect(200);

      expect(changed.body.form).toMatchObject({
        heading: 'Light up <your> yard',
        accentColor: '#1A2B4C',
        askAddress: false,
        buttonLabel: 'Send request',
      });

      const page = await t.http.get(formPath()).expect(200);

      expect(page.text).toContain('Light up &lt;your&gt; yard');
      expect(page.text).toContain('Which areas?');
      expect(page.text).not.toContain('addressLine1');

      const reset = await t.http
        .patch(`/v1/lead-sources/${sourceId}`)
        .set(headers)
        .send({ version: changed.body.version, form: { heading: null } })
        .expect(200);

      expect(reset.body.form).toMatchObject({ heading: 'Request a quote', askAddress: false });

      await t.http
        .patch(`/v1/lead-sources/${sourceId}`)
        .set(headers)
        .send({ version: reset.body.version, form: { accentColor: 'red;}' } })
        .expect(422);
    });

    it('records which web page a lead came from, without its private parts', async () => {
      await t.http
        .post(formPath())
        .send({
          name: 'Jamie Fox',
          phone: '5125550177',
          pageUrl: 'https://glow.example/pool?utm_campaign=spring&session=secret',
        })
        .expect(202);
      // A strange address never costs the contractor a lead.
      await t.http
        .post(formPath())
        .send({ name: 'Jamie Lamb', phone: '5125550178', pageUrl: 'javascript:alert(1)' })
        .expect(202);

      const list = await t.http.get('/v1/leads?q=jamie').set(headers).expect(200);

      expect(list.body.items).toEqual([
        expect.objectContaining({ name: 'Jamie Lamb', pageUrl: null }),
        expect.objectContaining({
          name: 'Jamie Fox',
          pageUrl: 'https://glow.example/pool?utm_campaign=spring',
        }),
      ]);
    });

    it('answers a person in words when a plain form post has no contact details', async () => {
      const res = await t.http
        .post(formPath())
        .set('Accept', 'text/html')
        .type('form')
        .send({ name: 'No Contact' })
        .expect(422)
        .expect('Content-Type', /html/);

      expect(res.text).toContain('email address or a phone number');
    });

    it('stops working when the key is rotated or the source turned off', async () => {
      const rotated = await t.http
        .post(`/v1/lead-sources/${sourceId}/rotate-form-key`)
        .set(headers)
        .expect(200);
      const oldPath = formPath();

      formUrl = new URL(rotated.body.formUrl).pathname;
      expect(formUrl).not.toBe(oldPath);

      const gone = await t.http
        .post(oldPath)
        .send({ name: 'X', email: 'x@example.com' })
        .expect(404);

      expect(gone.body.code).toBe('lead_form_not_found');

      const gonePage = await t.http.get(oldPath).expect(404).expect('Content-Type', /html/);

      expect(gonePage.text).toContain('no longer in use');

      await t.http
        .patch(`/v1/lead-sources/${sourceId}`)
        .set(headers)
        .send({ version: rotated.body.version, active: false })
        .expect(200);
      await t.http.post(formPath()).send({ name: 'Y', email: 'y@example.com' }).expect(404);
    });

    it('lets only admins manage sources', async () => {
      await t.http
        .post('/v1/lead-sources')
        .set({ ...seller.auth, 'X-Company-Id': companyId })
        .send({ name: 'Home show', kind: 'event' })
        .expect(403);

      const bad = await t.http
        .post('/v1/lead-sources')
        .set(headers)
        .send({ name: 'Insecure', kind: 'website_form', thankYouUrl: 'http://glow.example' })
        .expect(422);

      expect(bad.body.code).toBe('thank_you_url_invalid');
    });
  });
});
