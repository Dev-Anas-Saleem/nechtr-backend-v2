import { randomUUID } from 'node:crypto';

import { newId } from '../src/common/ids.js';
import { accessories, fixtureBrands } from '../src/database/schema/index.js';
import {
  addMember,
  createCatalogFixture,
  createCompany,
  createSceneWithPhoto,
  createTestApp,
  newUser,
  setPlatformRole,
  type TestApp,
  type TestUser,
} from './helpers.js';

interface Quote {
  supplier: { id: string; name: string };
  discountPct: number;
  preferred: boolean;
  subtotalCents: number;
  listSubtotalCents: number;
  missingLineIds: string[];
  lines: Array<{ lineId: string; sku: string | null; totalCents: number | null }>;
}

describe('suppliers and BOM pricing', () => {
  let t: TestApp;
  let editor: TestUser;
  let owner: TestUser;
  let designer: TestUser;
  let headers: Record<string, string>;
  let spotId: string;
  let stakeId: string;
  let valleyId: string;
  let coastId: string;
  let bomBase: string;
  const run = randomUUID().slice(0, 8);

  beforeAll(async () => {
    t = await createTestApp();
    editor = newUser();
    owner = newUser();
    designer = newUser();
    await setPlatformRole(t, editor, 'catalog_editor');

    const companyId = await createCompany(t, owner);

    await addMember(t, companyId, designer, 'designer');
    headers = { ...owner.auth, 'X-Company-Id': companyId };
    spotId = await createCatalogFixture(t, { name: 'Spot', wattage: 5 });

    const brandId = newId();

    stakeId = newId();
    await t.db.system(async (tx) => {
      await tx.insert(fixtureBrands).values({ id: brandId, name: `Parts ${brandId}` });
      await tx
        .insert(accessories)
        .values({ id: stakeId, brandId, model: 'ST', name: 'Stake', kind: 'stake' });
    });

    const valley = await t.http
      .post('/v1/admin/suppliers')
      .set(editor.auth)
      .send({ name: `Valley ${run}`, orderEmail: 'orders@valley.example' })
      .expect(201);
    const coast = await t.http
      .post('/v1/admin/suppliers')
      .set(editor.auth)
      .send({ name: `Coast ${run}` })
      .expect(201);

    valleyId = valley.body.id;
    coastId = coast.body.id;

    await t.http
      .put(`/v1/admin/suppliers/${valleyId}/items`)
      .set(editor.auth)
      .send({
        items: [
          { fixtureId: spotId, sku: 'V-SPOT', unitPriceCents: 10000 },
          { accessoryId: stakeId, sku: 'V-STAKE', unitPriceCents: 500 },
        ],
      })
      .expect(200);
    await t.http
      .put(`/v1/admin/suppliers/${coastId}/items`)
      .set(editor.auth)
      .send({ items: [{ fixtureId: spotId, sku: 'C-SPOT', unitPriceCents: 9000 }] })
      .expect(200);

    const { projectId } = await createSceneWithPhoto(t, headers);
    const bom = await t.http
      .post(`/v1/projects/${projectId}/boms`)
      .set(headers)
      .send({ name: 'Priced', fromDesign: false })
      .expect(201);

    bomBase = `/v1/projects/${projectId}/boms/${bom.body.id}`;
    await t.http.post(`${bomBase}/lines`).set(headers).send({ fixtureId: spotId, quantity: 4 });
    await t.http.post(`${bomBase}/lines`).set(headers).send({ accessoryId: stakeId, quantity: 4 });
    await t.http
      .post(`${bomBase}/lines`)
      .set(headers)
      .send({ description: 'Labor', quantity: 1 })
      .expect(201);
  });
  afterAll(() => t.close());

  it('updates a price list in place', async () => {
    const res = await t.http
      .put(`/v1/admin/suppliers/${valleyId}/items`)
      .set(editor.auth)
      .send({ items: [{ fixtureId: spotId, sku: 'V-SPOT', unitPriceCents: 10000 }] })
      .expect(200);

    expect(res.body).toHaveLength(2);

    const bad = await t.http
      .put(`/v1/admin/suppliers/${valleyId}/items`)
      .set(editor.auth)
      .send({ items: [{ sku: 'X', unitPriceCents: 1 }] })
      .expect(422);

    expect(bad.body.code).toBe('supplier_item_invalid');
  });

  it('lets a company admin link suppliers with a discount and one preferred', async () => {
    await t.http
      .put(`/v1/company-suppliers/${valleyId}`)
      .set(headers)
      .send({ accountNumber: 'ACCT-1', discountPct: 10, preferred: true })
      .expect(200);
    await t.http.put(`/v1/company-suppliers/${coastId}`).set(headers).send({}).expect(200);

    const switched = await t.http
      .put(`/v1/company-suppliers/${coastId}`)
      .set(headers)
      .send({ preferred: true })
      .expect(200);

    expect(switched.body).toMatchObject({ preferred: true, discountPct: 0 });

    const list = await t.http.get('/v1/company-suppliers').set(headers).expect(200);

    expect(
      list.body.map((s: { supplier: { id: string }; preferred: boolean }) => [
        s.supplier.id,
        s.preferred,
      ]),
    ).toEqual([
      [coastId, true],
      [valleyId, false],
    ]);

    await t.http
      .put(`/v1/company-suppliers/${valleyId}`)
      .set({ ...designer.auth, 'X-Company-Id': headers['X-Company-Id']! })
      .send({ discountPct: 50 })
      .expect(403);
  });

  it('prices the BOM by each linked supplier', async () => {
    const res = await t.http.get(`${bomBase}/pricing`).set(headers).expect(200);
    const quotes = res.body as Quote[];

    expect(quotes.map((q) => q.supplier.id)).toEqual([coastId, valleyId]);

    const [coast, valley] = quotes;

    // Coast: 4 × 90.00, no stake price, no discount.
    expect(coast).toMatchObject({ subtotalCents: 36000, preferred: true });
    expect(coast!.missingLineIds).toHaveLength(1);
    // Valley: 4 × 90.00 (100.00 less 10%) + 4 × 4.50.
    expect(valley).toMatchObject({
      discountPct: 10,
      listSubtotalCents: 42000,
      subtotalCents: 37800,
      missingLineIds: [],
    });
  });

  it('exports CSV with one supplier’s part numbers and prices', async () => {
    const res = await t.http
      .get(`${bomBase}/export.csv`)
      .query({ supplierId: valleyId })
      .set(headers)
      .expect(200);
    const rows = res.text.trim().split('\r\n');

    expect(rows[0]).toBe(
      'Type,Brand,Model,Name,Quantity,Unit,Source,Notes,Supplier SKU,Unit price,Line total',
    );
    expect(rows.some((row) => row.endsWith(',V-SPOT,90.00,360.00'))).toBe(true);
    expect(rows.at(-1)).toBe(',,,Subtotal (USD),,,,,,,378.00');
  });

  it('unlinks a supplier', async () => {
    await t.http.delete(`/v1/company-suppliers/${coastId}`).set(headers).expect(204);

    const res = await t.http.get(`${bomBase}/pricing`).set(headers).expect(200);

    expect(res.body.map((q: Quote) => q.supplier.id)).toEqual([valleyId]);
  });
});
