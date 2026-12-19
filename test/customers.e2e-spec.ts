import { newId } from '../src/common/ids.js';
import { addMember, createCompany, createTestApp, newUser, type TestApp } from './helpers.js';

describe('customers and properties', () => {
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

  it('creates a client with their first property in one call, then edits and deletes', async () => {
    const created = await t.http
      .post('/v1/customers')
      .set(headers)
      .send({
        name: 'Pat Johnson',
        email: 'pat@example.com',
        phone: '+15125550100',
        preferredChannel: 'sms',
        property: {
          label: 'Home',
          addressLine1: '12 Oak Lane',
          city: 'Austin',
          region: 'TX',
          postalCode: '78701',
          country: 'us',
          latitude: 30.2672,
          longitude: -97.7431,
          notes: 'Gate code 1234',
        },
      })
      .expect(201);

    expect(created.body).toMatchObject({
      name: 'Pat Johnson',
      preferredChannel: 'sms',
      version: 1,
    });
    expect(created.body.properties).toHaveLength(1);
    expect(created.body.properties[0]).toMatchObject({
      label: 'Home',
      country: 'US',
      formattedAddress: '12 Oak Lane, Austin, TX 78701',
    });

    const id = created.body.id as string;
    const base = `/v1/customers/${id}/properties`;
    const lake = await t.http
      .post(base)
      .set(headers)
      .send({ label: 'Lake house', city: 'Marble Falls' })
      .expect(201);
    const list = await t.http.get(base).set(headers).expect(200);

    expect(list.body.map((p: { label: string }) => p.label)).toEqual(['Home', 'Lake house']);

    await t.http
      .patch(`${base}/${lake.body.id}`)
      .set(headers)
      .send({ version: 1, addressLine1: '1 Shore Dr', latitude: 30 })
      .expect(422);
    await t.http
      .patch(`${base}/${lake.body.id}`)
      .set(headers)
      .send({ version: 1, addressLine1: '1 Shore Dr' })
      .expect(200);

    const updated = await t.http
      .patch(`/v1/customers/${id}`)
      .set(headers)
      .send({ version: 1, email: null, preferredChannel: 'email' })
      .expect(200);

    expect(updated.body).toMatchObject({ email: null, version: 2 });

    await t.http.delete(`/v1/customers/${id}`).set(headers).expect(204);
    await t.http.get(`/v1/customers/${id}`).set(headers).expect(404);
    await t.http.get(`${base}/${lake.body.id}`).set(headers).expect(404);

    const history = await t.http
      .get(`/v1/audit-events?targetType=customer&targetId=${id}`)
      .set(headers)
      .expect(200);

    expect(history.body.items.map((e: { action: string }) => e.action)).toEqual([
      'customer.deleted',
      'customer.updated',
      'customer.created',
    ]);
  });

  it('keeps the client on a project after the client is deleted', async () => {
    const created = await t.http
      .post('/v1/customers')
      .set(headers)
      .send({ name: 'Former client', property: { addressLine1: '9 Elm St' } })
      .expect(201);
    const propertyId = created.body.properties[0].id as string;
    const project = await t.http
      .post('/v1/projects')
      .set(headers)
      .send({ name: 'Elm St', propertyId })
      .expect(201);

    await t.http.delete(`/v1/customers/${created.body.id}`).set(headers).expect(204);
    const after = await t.http.get(`/v1/projects/${project.body.id}`).set(headers).expect(200);

    expect(after.body.client).toMatchObject({ name: 'Former client', propertyId });

    // But a deleted property can't be chosen for new work.
    const res = await t.http
      .post('/v1/projects')
      .set(headers)
      .send({ name: 'Again', propertyId })
      .expect(404);

    expect(res.body.code).toBe('property_not_found');
  });

  it('searches and paginates clients', async () => {
    const owner = newUser();
    const company = await createCompany(t, owner);
    const h = { ...owner.auth, 'X-Company-Id': company };

    for (const [name, email] of [
      ['Sam Lee', 'sam@lee.example'],
      ['Ana Nguyen', 'ana@example.com'],
      ['Lee Park', null],
    ]) {
      await t.http.post('/v1/customers').set(h).send({ name, email }).expect(201);
    }

    const lee = await t.http.get('/v1/customers?q=lee').set(h).expect(200);

    expect(lee.body.items.map((c: { name: string }) => c.name)).toEqual(['Lee Park', 'Sam Lee']);

    const first = await t.http.get('/v1/customers?limit=2').set(h).expect(200);
    const second = await t.http
      .get(`/v1/customers?limit=2&cursor=${first.body.nextCursor}`)
      .set(h)
      .expect(200);

    expect(second.body.items).toHaveLength(1);
    expect(second.body.nextCursor).toBeNull();
  });

  it('treats a repeated client-made id as a replay', async () => {
    const id = newId();
    const first = await t.http.post('/v1/customers').set(headers).send({ id, name: 'Offline' });
    const again = await t.http.post('/v1/customers').set(headers).send({ id, name: 'Retry' });

    expect(again.status).toBe(201);
    expect(again.body).toEqual(first.body);
  });

  it('lets installers read clients but not change them, and hides other companies', async () => {
    const installer = newUser();
    const sales = newUser();

    await addMember(t, companyId, installer, 'installer');
    await addMember(t, companyId, sales, 'sales');
    const as = (user: typeof installer) => ({ ...user.auth, 'X-Company-Id': companyId });
    const created = await t.http
      .post('/v1/customers')
      .set(as(sales))
      .send({ name: 'Sold by sales' })
      .expect(201);

    await t.http.get(`/v1/customers/${created.body.id}`).set(as(installer)).expect(200);
    await t.http.post('/v1/customers').set(as(installer)).send({ name: 'x' }).expect(403);
    await t.http.delete(`/v1/customers/${created.body.id}`).set(as(sales)).expect(403);

    const mallory = newUser();
    const malloryCompany = await createCompany(t, mallory);

    await t.http
      .get(`/v1/customers/${created.body.id}`)
      .set({ ...mallory.auth, 'X-Company-Id': malloryCompany })
      .expect(404);
  });
});
