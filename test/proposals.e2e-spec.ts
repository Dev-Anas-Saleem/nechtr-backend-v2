import { randomUUID } from 'node:crypto';

import {
  addMember,
  createCatalogFixture,
  createCompany,
  createTestApp,
  newUser,
  setPlatformRole,
  type TestApp,
  type TestUser,
} from './helpers.js';

interface Option {
  id: string;
  name: string;
  position: number;
  recommended: boolean;
  materialCostSource: string;
  version: number;
  items: Array<{ name: string; detail: string | null; quantity: number }>;
  price: Record<string, number>;
}

describe('proposals', () => {
  let t: TestApp;
  let owner: TestUser;
  let headers: Record<string, string>;
  let companyId: string;
  let projectId: string;
  let bomId: string;
  const run = randomUUID().slice(0, 8);

  beforeAll(async () => {
    t = await createTestApp();
    owner = newUser();
    companyId = await createCompany(t, owner, 'Glow Landscape Lighting');
    headers = { ...owner.auth, 'X-Company-Id': companyId };

    await t.http
      .patch('/v1/companies/current/settings')
      .set(headers)
      .send({
        version: 0,
        laborRateCents: 8500,
        markupPercent: 35,
        taxRatePercent: 8.25,
        depositPercent: 50,
        proposalValidDays: 14,
        proposalTerms: '50% deposit to schedule, balance on completion.',
      })
      .expect(200);

    const customer = await t.http
      .post('/v1/customers')
      .set(headers)
      .send({ name: 'Pat Johnson', email: 'pat@example.com', property: { addressLine1: '12 Oak' } })
      .expect(201);
    const project = await t.http
      .post('/v1/projects')
      .set(headers)
      .send({ name: 'Johnson residence', propertyId: customer.body.properties[0].id })
      .expect(201);

    projectId = project.body.id;

    // A supplier that prices the fixture at $100.00, so 10 of them cost $1,000.00.
    const editor = newUser();

    await setPlatformRole(t, editor, 'catalog_editor');

    const fixtureId = await createCatalogFixture(t, { name: 'Brass bullet spot' });
    const supplier = await t.http
      .post('/v1/admin/suppliers')
      .set(editor.auth)
      .send({ name: `Proposal supply ${run}` })
      .expect(201);

    await t.http
      .put(`/v1/admin/suppliers/${supplier.body.id}/items`)
      .set(editor.auth)
      .send({ items: [{ fixtureId, sku: 'SPOT', unitPriceCents: 10_000 }] })
      .expect(200);
    await t.http
      .put(`/v1/company-suppliers/${supplier.body.id}`)
      .set(headers)
      .send({ preferred: true })
      .expect(200);

    const bom = await t.http
      .post(`/v1/projects/${projectId}/boms`)
      .set(headers)
      .send({ name: 'Front yard', fromDesign: false })
      .expect(201);

    bomId = bom.body.id;
    await t.http
      .post(`/v1/projects/${projectId}/boms/${bomId}/lines`)
      .set(headers)
      .send({ fixtureId, quantity: 10 })
      .expect(201);
  });
  afterAll(() => t.close());

  async function createDraft(): Promise<{ id: string; number: number; options: Option[] }> {
    const res = await t.http
      .post(`/v1/projects/${projectId}/proposals`)
      .set(headers)
      .send({
        options: [
          { name: 'Good', bomId, laborHours: 4 },
          { name: 'Better', bomId, laborHours: 6, discountCents: 5000 },
          { name: 'Best', materialCostCents: 200_000, laborHours: 10 },
        ],
        recommendedOption: 1,
      })
      .expect(201);

    return res.body;
  }

  it('starts a proposal with good, better and best options, priced live', async () => {
    const res = await t.http
      .post(`/v1/projects/${projectId}/proposals`)
      .set(headers)
      .send({
        intro: 'Thanks for walking the yard with us.',
        options: [
          { name: 'Good', bomId, laborHours: 4 },
          { name: 'Better', bomId, laborHours: 6, discountCents: 5000 },
          { name: 'Best', materialCostCents: 200_000, laborHours: 10 },
        ],
        recommendedOption: 1,
      })
      .expect(201);

    expect(res.body).toMatchObject({
      projectId,
      title: 'Lighting proposal: Johnson residence',
      intro: 'Thanks for walking the yard with us.',
      terms: '50% deposit to schedule, balance on completion.',
      validDays: 14,
      status: 'draft',
      currency: 'USD',
      client: { name: 'Pat Johnson', email: 'pat@example.com' },
      sentAt: null,
    });
    expect(res.body.number).toBeGreaterThanOrEqual(1001);

    const [good, better, best] = res.body.options as Option[];

    expect(good).toMatchObject({ name: 'Good', position: 0, materialCostSource: 'bom' });
    expect(good!.items).toContainEqual(
      expect.objectContaining({ name: 'Brass bullet spot', quantity: 10 }),
    );
    // $1,000 parts + 35% markup, 4 h at $85, 8.25% tax on materials, 50% deposit.
    expect(good!.price).toEqual({
      materialCostCents: 100_000,
      markupCents: 35_000,
      materialsCents: 135_000,
      laborCents: 34_000,
      subtotalCents: 169_000,
      discountCents: 0,
      taxCents: 11_138,
      totalCents: 180_138,
      depositCents: 90_069,
    });
    expect(better).toMatchObject({ recommended: true, price: { discountCents: 5000 } });
    expect(res.body.recommendedOptionId).toBe(better!.id);
    expect(best).toMatchObject({ materialCostSource: 'manual', items: [] });
    expect(best!.price.materialCostCents).toBe(200_000);

    const history = await t.http
      .get(`/v1/audit-events?targetType=proposal&targetId=${res.body.id}`)
      .set(headers)
      .expect(200);

    expect(history.body.items[0]).toMatchObject({ action: 'proposal.created', projectId });
  });

  it('numbers proposals one after another within the company', async () => {
    const first = await createDraft();
    const second = await createDraft();

    expect(second.number).toBe(first.number + 1);
  });

  it('edits, moves and removes options, and catches stale edits', async () => {
    const draft = await createDraft();
    const [good, better, best] = draft.options;

    const moved = await t.http
      .patch(`/v1/proposals/${draft.id}/options/${best!.id}`)
      .set(headers)
      .send({ version: best!.version, position: 0, name: 'Premium', laborHours: 12 })
      .expect(200);

    expect(moved.body.options.map((o: Option) => o.name)).toEqual(['Premium', 'Good', 'Better']);
    expect(moved.body.options[0].price.laborCents).toBe(102_000);

    await t.http
      .patch(`/v1/proposals/${draft.id}/options/${best!.id}`)
      .set(headers)
      .send({ version: best!.version, name: 'Stale' })
      .expect(409);

    const removed = await t.http
      .delete(`/v1/proposals/${draft.id}/options/${better!.id}`)
      .set(headers)
      .expect(200);

    expect(removed.body.options.map((o: Option) => [o.name, o.position])).toEqual([
      ['Premium', 0],
      ['Good', 1],
    ]);
    // The recommended option went with it.
    expect(removed.body.recommendedOptionId).toBeNull();

    const updated = await t.http
      .patch(`/v1/proposals/${draft.id}`)
      .set(headers)
      .send({
        version: removed.body.version,
        title: 'Front yard lighting',
        recommendedOptionId: good!.id,
      })
      .expect(200);

    expect(updated.body).toMatchObject({
      title: 'Front yard lighting',
      recommendedOptionId: good!.id,
    });

    await t.http
      .patch(`/v1/proposals/${draft.id}`)
      .set(headers)
      .send({ version: removed.body.version, title: 'Stale' })
      .expect(409);

    const added = await t.http
      .post(`/v1/proposals/${draft.id}/options`)
      .set(headers)
      .send({ name: 'Starter', laborHours: 2, position: 0 })
      .expect(201);

    expect(added.body.options.map((o: Option) => o.name)).toEqual(['Starter', 'Premium', 'Good']);

    await t.http
      .post(`/v1/proposals/${draft.id}/options`)
      .set(headers)
      .send({ name: 'Fourth' })
      .expect(201);

    const tooMany = await t.http
      .post(`/v1/proposals/${draft.id}/options`)
      .set(headers)
      .send({ name: 'Fifth' })
      .expect(409);

    expect(tooMany.body.code).toBe('too_many_options');
  });

  it('refuses a BOM from another project, and an option id from another proposal', async () => {
    const other = await t.http
      .post('/v1/projects')
      .set(headers)
      .send({ name: 'Other job' })
      .expect(201);
    const res = await t.http
      .post(`/v1/projects/${other.body.id}/proposals`)
      .set(headers)
      .send({ options: [{ name: 'Good', bomId }] })
      .expect(404);

    expect(res.body.code).toBe('bom_not_found');

    const a = await createDraft();
    const b = await createDraft();

    await t.http
      .patch(`/v1/proposals/${a.id}/options/${b.options[0]!.id}`)
      .set(headers)
      .send({ version: 1, name: 'Nope' })
      .expect(404);
  });

  it('deletes drafts, but withdraws or revises only what was sent', async () => {
    const draft = await createDraft();

    const revise = await t.http.post(`/v1/proposals/${draft.id}/revise`).set(headers).expect(409);

    expect(revise.body.code).toBe('proposal_is_draft');

    const withdraw = await t.http
      .post(`/v1/proposals/${draft.id}/withdraw`)
      .set(headers)
      .expect(409);

    expect(withdraw.body.code).toBe('proposal_not_sent');

    await t.http.delete(`/v1/proposals/${draft.id}`).set(headers).expect(204);
    await t.http.get(`/v1/proposals/${draft.id}`).set(headers).expect(404);

    const list = await t.http.get(`/v1/projects/${projectId}/proposals`).set(headers).expect(200);

    expect(list.body.map((p: { id: string }) => p.id)).not.toContain(draft.id);
  });

  it('lets viewers read proposals, sales edit them, and keeps installers out', async () => {
    const draft = await createDraft();
    const viewer = newUser();
    const installer = newUser();
    const sales = newUser();

    await addMember(t, companyId, viewer, 'viewer');
    await addMember(t, companyId, installer, 'installer');
    await addMember(t, companyId, sales, 'sales');

    const as = (user: TestUser) => ({ ...user.auth, 'X-Company-Id': companyId });

    await t.http.get(`/v1/proposals/${draft.id}`).set(as(viewer)).expect(200);
    await t.http
      .post(`/v1/proposals/${draft.id}/options`)
      .set(as(viewer))
      .send({ name: 'Nope' })
      .expect(403);
    await t.http.get(`/v1/proposals/${draft.id}`).set(as(installer)).expect(403);
    await t.http
      .post(`/v1/proposals/${draft.id}/options`)
      .set(as(sales))
      .send({ name: 'Add-on' })
      .expect(201);
  });

  it("hides another company's proposals", async () => {
    const draft = await createDraft();
    const stranger = newUser();
    const otherCompany = await createCompany(t, stranger, 'Other Co');

    await t.http
      .get(`/v1/proposals/${draft.id}`)
      .set({ ...stranger.auth, 'X-Company-Id': otherCompany })
      .expect(404);
  });
});
