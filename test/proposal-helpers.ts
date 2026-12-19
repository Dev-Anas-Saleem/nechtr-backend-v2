import { randomUUID } from 'node:crypto';

import {
  createCatalogFixture,
  createCompany,
  newUser,
  setPlatformRole,
  type TestApp,
  type TestUser,
} from './helpers.js';

export interface ProposalSetup {
  owner: TestUser;
  headers: Record<string, string>;
  companyId: string;
  customerId: string;
  projectId: string;
  /** Ten fixtures a supplier prices at $100.00 each: $1,000.00 of parts. */
  bomId: string;
}

/**
 * A company with pricing settings ($85/h labor, 35% markup, 8.25% tax on materials, 50%
 * deposit), a client with a property, a project there, and a BOM a preferred supplier prices.
 */
export async function setUpProposalCompany(t: TestApp): Promise<ProposalSetup> {
  const owner = newUser();
  const companyId = await createCompany(t, owner, 'Glow Landscape Lighting');
  const headers = { ...owner.auth, 'X-Company-Id': companyId };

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
      contactEmail: 'office@glow.example',
    })
    .expect(200);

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
  const project = await t.http
    .post('/v1/projects')
    .set(headers)
    .send({ name: 'Johnson residence', propertyId: customer.body.properties[0].id })
    .expect(201);
  const projectId: string = project.body.id;
  const editor = newUser();

  await setPlatformRole(t, editor, 'catalog_editor');

  const fixtureId = await createCatalogFixture(t, { name: 'Brass bullet spot' });
  const supplier = await t.http
    .post('/v1/admin/suppliers')
    .set(editor.auth)
    .send({ name: `Proposal supply ${randomUUID().slice(0, 8)}` })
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

  await t.http
    .post(`/v1/projects/${projectId}/boms/${bom.body.id}/lines`)
    .set(headers)
    .send({ fixtureId, quantity: 10 })
    .expect(201);

  return { owner, headers, companyId, customerId: customer.body.id, projectId, bomId: bom.body.id };
}

/** Good (BOM + 4 h), Better (BOM + 6 h − $50, recommended), Best ($2,000 of parts + 10 h). */
export const THREE_OPTIONS = (bomId: string) => ({
  options: [
    { name: 'Good', bomId, laborHours: 4 },
    { name: 'Better', bomId, laborHours: 6, discountCents: 5000 },
    { name: 'Best', materialCostCents: 200_000, laborHours: 10 },
  ],
  recommendedOption: 1,
});
