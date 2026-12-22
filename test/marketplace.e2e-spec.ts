import { randomUUID } from 'node:crypto';

import { and, eq, inArray } from 'drizzle-orm';

import { newId } from '../src/common/ids.js';
import {
  accessories,
  auditEvents,
  fixtureBrands,
  fixtures,
  supplierItems,
} from '../src/database/schema/index.js';
import {
  addMember,
  createCompany,
  createTestApp,
  newUser,
  setPlatformRole,
  waitFor,
  type TestApp,
  type TestUser,
} from './helpers.js';

// Responses are read loosely here; the DTOs describe them.
// oxlint-disable-next-line typescript/no-explicit-any
type Json = Record<string, any>;

describe('marketplace', () => {
  /** In every name, so searches only find this run's items (the test database keeps rows). */
  const run = randomUUID().slice(0, 8);
  let t: TestApp;
  let editor: TestUser;
  let owner: TestUser;
  let companyId: string;
  let headers: Record<string, string>;
  let projectId: string;
  const brass = { id: newId(), name: `Brass ${run}` };
  const coastal = { id: newId(), name: `Coastal ${run}` };
  /** Brass spot: both suppliers. Path light: Coast only. Wire: Valley only, 250 ft spools. */
  const spotId = newId();
  const pathId = newId();
  const wireId = newId();
  const unsoldId = newId();
  let valleyId: string;
  let coastId: string;
  let euroId: string;

  beforeAll(async () => {
    t = await createTestApp({ worker: true });
    editor = newUser();
    owner = newUser();
    await setPlatformRole(t, editor, 'catalog_editor');
    companyId = await createCompany(t, owner);
    headers = { ...owner.auth, 'X-Company-Id': companyId };

    const settings = await t.http.get('/v1/companies/current/settings').set(headers).expect(200);

    await t.http
      .patch('/v1/companies/current/settings')
      .set(headers)
      .send({ version: settings.body.version, address: '9 Shop Road, Austin, TX' })
      .expect(200);

    const project = await t.http
      .post('/v1/projects')
      .set(headers)
      .send({ name: 'Johnson residence' })
      .expect(201);

    projectId = project.body.id;
    await t.db.system(async (tx) => {
      await tx.insert(fixtureBrands).values([brass, coastal]);
      await tx.insert(fixtures).values([
        {
          id: spotId,
          brandId: brass.id,
          model: 'SP-1',
          name: `A spot ${run}`,
          fixtureType: 'spot',
          aliases: [`bullet${run}`],
        },
        {
          id: pathId,
          brandId: coastal.id,
          model: 'PA-1',
          name: `B path ${run}`,
          fixtureType: 'path',
        },
        {
          id: unsoldId,
          brandId: brass.id,
          model: 'NO-1',
          name: `D unsold ${run}`,
          fixtureType: 'path',
        },
      ]);
      await tx.insert(accessories).values({
        id: wireId,
        brandId: brass.id,
        model: 'W-12',
        name: `C wire ${run}`,
        kind: 'wire',
        unit: 'ft',
      });
    });

    valleyId = await supplier({
      name: `Valley ${run}`,
      orderEmail: 'orders@valley.example',
      minOrderCents: 50_000,
    });
    coastId = await supplier({ name: `Coast ${run}`, orderEmail: 'orders@coast.example' });
    euroId = await supplier({ name: `Euro ${run}`, currency: 'EUR' });
    await prices(valleyId, [
      { fixtureId: spotId, sku: `V-SPOT-${run}`, unitPriceCents: 10_000, stockStatus: 'in_stock' },
      {
        accessoryId: wireId,
        sku: `V-WIRE-${run}`,
        unitPriceCents: 45,
        minQuantity: 250,
        orderMultiple: 250,
      },
    ]);
    await prices(coastId, [
      { fixtureId: spotId, sku: `C-SPOT-${run}`, unitPriceCents: 9500, stockStatus: 'backorder' },
      {
        fixtureId: pathId,
        sku: `C-PATH-${run}`,
        unitPriceCents: 7000,
        stockStatus: 'low_stock',
        leadTimeDays: 4,
      },
    ]);
    await prices(euroId, [{ fixtureId: spotId, sku: `E-SPOT-${run}`, unitPriceCents: 100 }]);
    // The company buys from Valley at 10% off: $90.00 beats Coast's $95.00.
    await t.http
      .put(`/v1/company-suppliers/${valleyId}`)
      .set(headers)
      .send({ discountPct: 10, accountNumber: 'GLOW-7', preferred: true })
      .expect(200);
  });
  afterAll(() => t.close());

  async function supplier(body: Json): Promise<string> {
    const res = await t.http.post('/v1/admin/suppliers').set(editor.auth).send(body).expect(201);

    return res.body.id as string;
  }

  async function prices(supplierId: string, items: Json[]): Promise<void> {
    await t.http
      .put(`/v1/admin/suppliers/${supplierId}/items`)
      .set(editor.auth)
      .send({ items })
      .expect(200);
  }

  async function search(query: Json, as = headers): Promise<Json> {
    const res = await t.http.get('/v1/marketplace/items').query(query).set(as).expect(200);

    return res.body as Json;
  }

  const ids = (page: Json) => (page.items as Json[]).map((item) => item.id as string);

  async function offerId(itemId: string, supplierId: string): Promise<string> {
    const res = await t.http.get(`/v1/marketplace/items/${itemId}`).set(headers).expect(200);

    return (res.body.offers as Json[]).find((offer) => offer.supplier.id === supplierId)!
      .id as string;
  }

  function put(offer: string, quantity: number, as = headers) {
    return t.http.put(`/v1/marketplace/cart/items/${offer}`).set(as).send({ quantity });
  }

  it('finds items of every brand and compares what each supplier charges this company', async () => {
    const page = await search({ q: run });

    // What nobody sells is not in the marketplace.
    expect(ids(page)).toEqual([spotId, pathId, wireId]);

    const spot = page.items[0] as Json;

    expect(spot).toMatchObject({ itemType: 'fixture', accessory: null });
    expect(spot.fixture.brand.name).toBe(brass.name);
    // Valley's 10% off beats Coast; another currency can't be compared, so it comes last.
    expect(
      (spot.offers as Json[]).map((o) => [o.supplier.id, o.netUnitPriceCents, o.linked]),
    ).toEqual([
      [valleyId, 9000, true],
      [coastId, 9500, false],
      [euroId, 100, false],
    ]);
    expect(page.items[1].offers[0]).toMatchObject({ stockStatus: 'low_stock', leadTimeDays: 4 });
    expect(page.items[2].accessory).toMatchObject({ unit: 'ft', kind: 'wire' });

    // Another company has no discount with Valley, so Coast is cheaper there.
    const other = newUser();
    const otherId = await createCompany(t, other);
    const theirs = await search(
      { q: `A spot ${run}` },
      {
        ...other.auth,
        'X-Company-Id': otherId,
      },
    );

    expect((theirs.items[0].offers as Json[]).map((o) => o.netUnitPriceCents)).toEqual([
      9500, 10_000, 100,
    ]);
  });

  it('filters by brand, type, supplier, stock and part number', async () => {
    expect(ids(await search({ brandId: coastal.id }))).toEqual([pathId]);
    expect(ids(await search({ q: run, itemType: 'accessory' }))).toEqual([wireId]);
    expect(ids(await search({ q: run, fixtureType: 'path' }))).toEqual([pathId]);
    expect(ids(await search({ q: run, accessoryKind: 'wire' }))).toEqual([wireId]);
    expect(ids(await search({ q: `c-path-${run}` }))).toEqual([pathId]);
    expect(ids(await search({ q: `bullet${run}` }))).toEqual([spotId]);
    expect(ids(await search({ q: run, mySuppliers: true }))).toEqual([spotId, wireId]);
    expect(ids(await search({ q: run, mySuppliers: false }))).toHaveLength(3);
    // A wildcard typed by the user is matched as it is.
    expect(ids(await search({ q: `%${run}` }))).toEqual([]);

    const coast = await search({ supplierId: coastId });

    expect(ids(coast)).toEqual([spotId, pathId]);
    expect((coast.items[0].offers as Json[]).map((o) => o.supplier.id)).toEqual([coastId]);

    // Coast has the spot on backorder, so only Valley's offer is left.
    const inStock = await search({ q: run, inStock: true });

    expect(ids(inStock)).toEqual([spotId, pathId]);
    expect((inStock.items[0].offers as Json[]).map((o) => o.supplier.id)).toEqual([valleyId]);

    await t.http.get('/v1/marketplace/items').query({ inStock: 'maybe' }).set(headers).expect(422);
  });

  it('pages by name and by price', async () => {
    for (const [sort, expected] of [
      ['name', [spotId, pathId, wireId]],
      ['price', [wireId, pathId, spotId]],
    ] as const) {
      const seen: string[] = [];
      let cursor: string | undefined;

      do {
        const page = await search({ q: run, sort, limit: 1, cursor });

        seen.push(...ids(page));
        cursor = page.nextCursor ?? undefined;
      } while (cursor && seen.length < 10);

      expect(seen).toEqual(expected);
    }

    const { nextCursor } = await search({ q: run, sort: 'name', limit: 1 });

    await t.http
      .get('/v1/marketplace/items')
      .query({ q: run, sort: 'price', cursor: nextCursor })
      .set(headers)
      .expect(400)
      .expect((r) => expect(r.body.code).toBe('invalid_cursor'));
  });

  it('lists brands and suppliers, the ones the company buys from first', async () => {
    const brands = await t.http.get('/v1/marketplace/brands').set(headers).expect(200);
    const mine = (brands.body as Json[]).filter((b) => (b.brand.name as string).includes(run));

    expect(mine).toEqual([
      expect.objectContaining({ itemCount: 2, supplierCount: 3 }),
      expect.objectContaining({ itemCount: 1, supplierCount: 1 }),
    ]);

    const suppliers = await t.http.get('/v1/marketplace/suppliers').set(headers).expect(200);

    expect(suppliers.body[0]).toMatchObject({
      supplier: { id: valleyId, minOrderCents: 50_000 },
      linked: true,
      preferred: true,
      discountPct: 10,
      itemCount: 2,
      brands: [brass.name],
    });
    expect((suppliers.body as Json[]).find((row) => row.supplier.id === coastId)).toMatchObject({
      linked: false,
      itemCount: 2,
      brands: [brass.name, coastal.name],
    });
  });

  it('checks out a mixed cart into one draft order per supplier for a project', async () => {
    const empty = await t.http.get('/v1/marketplace/cart').set(headers).expect(200);

    expect(empty.body).toEqual({ version: 0, lineCount: 0, suppliers: [], totals: [] });

    const spot = await offerId(spotId, valleyId);
    const wire = await offerId(wireId, valleyId);
    const path = await offerId(pathId, coastId);

    await put(spot, 2).expect(200);
    await put(wire, 600)
      .expect(422)
      .expect((r) =>
        expect(r.body).toMatchObject({ code: 'quantity_not_sold', suggestedQuantity: 750 }),
      );
    await put(wire, 750).expect(200);

    const full = await put(path, 4).expect(200);

    // The same again (a retry) changes nothing.
    await put(path, 4)
      .expect(200)
      .expect((r) => expect(r.body.version).toBe(full.body.version));
    // 45 cents less 10% is 41 (rounded per foot).
    expect(full.body).toMatchObject({
      lineCount: 3,
      totals: [{ currency: 'USD', subtotalCents: 28_000 + 18_000 + 750 * 41 }],
    });
    expect(
      (full.body.suppliers as Json[]).map((s) => [
        s.supplier.id,
        s.subtotalCents,
        s.belowMinimumCents,
      ]),
    ).toEqual([
      [coastId, 28_000, 0],
      [valleyId, 48_750, 1250],
    ]);

    await t.http
      .post('/v1/marketplace/cart/checkout')
      .set(headers)
      .send({ version: full.body.version - 1, projectId })
      .expect(409)
      .expect((r) => expect(r.body.code).toBe('version_conflict'));

    const checkout = {
      id: randomUUID(),
      version: full.body.version,
      projectId,
      shipTo: '12 Oak Lane',
      neededBy: '2027-02-01',
    };
    const done = await t.http
      .post('/v1/marketplace/cart/checkout')
      .set(headers)
      .send(checkout)
      .expect(201);
    const orders = done.body.orders as Json[];

    expect(done.body.cart.lineCount).toBe(0);
    expect(orders).toHaveLength(2);
    expect(orders[1]).toMatchObject({
      status: 'draft',
      projectId,
      checkoutId: checkout.id,
      accountNumber: 'GLOW-7',
      shipTo: '12 Oak Lane',
      neededBy: '2027-02-01',
      subtotalCents: 48_750,
      supplier: { id: valleyId },
    });
    expect((orders[1]!.lines as Json[]).map((l) => [l.sku, l.quantity, l.unit])).toEqual([
      [`V-SPOT-${run}`, 2, 'each'],
      [`V-WIRE-${run}`, 750, 'ft'],
    ]);

    // Sent again after a dropped connection: the same orders, no new ones.
    const again = await t.http
      .post('/v1/marketplace/cart/checkout')
      .set(headers)
      .send(checkout)
      .expect(201);

    expect((again.body.orders as Json[]).map((o) => o.id)).toEqual(orders.map((o) => o.id));
    await t.http
      .get(`/v1/projects/${projectId}/orders`)
      .set(headers)
      .expect(200)
      .expect((r) => expect(r.body).toHaveLength(2));

    const audit = await t.db.system((tx) =>
      tx
        .select({ action: auditEvents.action })
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.companyId, companyId),
            inArray(auditEvents.targetType, ['marketplace_cart', 'purchase_order']),
          ),
        ),
    );

    expect(audit.map((row) => row.action).sort()).toEqual([
      'marketplace_cart.checked_out',
      'marketplace_cart.item_added',
      'marketplace_cart.item_added',
      'marketplace_cart.item_added',
      'purchase_order.created',
      'purchase_order.created',
    ]);
  });

  it('orders shop stock without a project, a deposit or a stage', async () => {
    await put(await offerId(spotId, valleyId), 6).expect(200);
    const cart = await put(await offerId(pathId, coastId), 2).expect(200);
    const done = await t.http
      .post('/v1/marketplace/cart/checkout')
      .set(headers)
      .send({ version: cart.body.version, supplierIds: [valleyId] })
      .expect(201);
    const [order] = done.body.orders as [Json];

    expect(done.body.orders).toHaveLength(1);
    expect(order).toMatchObject({ projectId: null, shipTo: '9 Shop Road, Austin, TX' });
    // The other supplier's items wait in the cart.
    expect(done.body.cart).toMatchObject({ lineCount: 1 });

    // Orders wait for the client's deposit by default; stock has no client.
    const sent = await t.http
      .post(`/v1/orders/${order.id}/send`)
      .set(headers)
      .send({ version: order.version })
      .expect(200);

    expect(sent.body).toMatchObject({ status: 'sent', sentTo: 'orders@valley.example' });

    const pdf = await waitFor(async () => {
      const res = await t.http.get(`/v1/documents/${sent.body.documentId}`).set(headers);

      return res.body.status === 'ready' ? (res.body as Json) : undefined;
    });

    expect(pdf).toMatchObject({ kind: 'purchase_order', projectId: null });

    await t.http
      .post(`/v1/orders/${order.id}/receive`)
      .set(headers)
      .send({ all: true })
      .expect(200)
      .expect((r) => expect(r.body.status).toBe('delivered'));

    for (const [stock, expected] of [
      [true, 1],
      [false, 2],
    ] as const) {
      const list = await t.http.get('/v1/orders').query({ stock }).set(headers).expect(200);

      expect(list.body.items).toHaveLength(expected);
    }
  });

  it('points out price changes and refuses to check out what is no longer sold', async () => {
    const path = await offerId(pathId, coastId);

    await prices(coastId, [{ fixtureId: pathId, sku: `C-PATH-${run}`, unitPriceCents: 7500 }]);

    const changed = await t.http.get('/v1/marketplace/cart').set(headers).expect(200);

    // Stock and lead time were left out of the update, so they stay.
    expect(changed.body.suppliers[0].lines[0]).toMatchObject({
      unitPriceCents: 7500,
      previousUnitPriceCents: 7000,
      stockStatus: 'low_stock',
      leadTimeDays: 4,
      problem: null,
    });

    await t.db.system((tx) =>
      tx.update(supplierItems).set({ active: false }).where(eq(supplierItems.id, path)),
    );

    const stale = await t.http.get('/v1/marketplace/cart').set(headers).expect(200);

    expect(stale.body.suppliers[0]).toMatchObject({
      subtotalCents: 0,
      lines: [{ problem: 'unavailable' }],
    });
    await t.http
      .post('/v1/marketplace/cart/checkout')
      .set(headers)
      .send({ version: stale.body.version })
      .expect(409)
      .expect((r) => {
        expect(r.body.code).toBe('cart_needs_attention');
        expect(r.body.items).toEqual([
          { offerId: path, problem: 'unavailable', suggestedQuantity: null },
        ]);
      });
    await put(path, 1)
      .expect(422)
      .expect((r) => expect(r.body.code).toBe('offer_unavailable'));

    const removed = await t.http
      .delete(`/v1/marketplace/cart/items/${path}`)
      .set(headers)
      .expect(200);

    expect(removed.body.lineCount).toBe(0);
    await t.http
      .post('/v1/marketplace/cart/checkout')
      .set(headers)
      .send({ version: removed.body.version })
      .expect(409)
      .expect((r) => expect(r.body.code).toBe('cart_empty'));
    await put(randomUUID(), 1).expect(404);
  });

  it('gives each member their own cart, lets viewers look and hides prices from installers', async () => {
    const as = async (role: 'sales' | 'viewer' | 'installer') => {
      const user = newUser();

      await addMember(t, companyId, user, role);

      return { ...user.auth, 'X-Company-Id': companyId };
    };

    const sales = await as('sales');
    const viewer = await as('viewer');
    const installer = await as('installer');
    const spot = await offerId(spotId, valleyId);

    await put(spot, 1, sales).expect(200);
    await t.http
      .get('/v1/marketplace/cart')
      .set(headers)
      .expect(200)
      .expect((r) => expect(r.body.lineCount).toBe(0));

    await search({ q: run }, viewer);
    await put(spot, 1, viewer).expect(403);
    await t.http.get('/v1/marketplace/items').set(installer).expect(403);
  });

  it('makes the orders once when two checkouts arrive together', async () => {
    const cart = await put(await offerId(spotId, valleyId), 3).expect(200);
    const send = () =>
      t.http
        .post('/v1/marketplace/cart/checkout')
        .set(headers)
        .send({ version: cart.body.version });
    const results = await Promise.all([send(), send()]);

    expect(results.map((r) => r.status).sort((a, b) => a - b)).toEqual([201, 409]);
  });
});
