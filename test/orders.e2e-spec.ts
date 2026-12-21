import { randomUUID } from 'node:crypto';

import { and, eq } from 'drizzle-orm';

import { auditEvents, notifications } from '../src/database/schema/index.js';
import {
  addMember,
  createCatalogFixture,
  createTestApp,
  newUser,
  setPlatformRole,
  userId,
  waitFor,
  type TestApp,
} from './helpers.js';
import { setUpProposalCompany, THREE_OPTIONS, type ProposalSetup } from './proposal-helpers.js';

interface OrderLine {
  id: string;
  itemType: string;
  description: string;
  sku: string | null;
  quantity: number;
  unitPriceCents: number | null;
  totalCents: number | null;
  receivedQuantity: number;
}

interface Order {
  id: string;
  number: number;
  status: string;
  partlyReceived: boolean;
  supplier: { id: string; name: string };
  proposalId: string | null;
  shipTo: string | null;
  subtotalCents: number;
  unpricedLines: number;
  lines: OrderLine[];
  sentTo: string | null;
  documentId: string | null;
  version: number;
}

describe('supplier orders (multi-brand ordering)', () => {
  let t: TestApp;
  let s: ProposalSetup;
  let brandSupplierId: string;
  let lampFixtureId: string;
  let proposalId: string;
  let orders: Order[];

  beforeAll(async () => {
    t = await createTestApp({ worker: true });
    s = await setUpProposalCompany(t);
    proposalId = await signProposal();

    // A second supplier that carries a brand the preferred one doesn't, at a 10% discount.
    const editor = newUser();

    await setPlatformRole(t, editor, 'catalog_editor');
    lampFixtureId = await createCatalogFixture(t, { name: 'Copper path light' });

    const brand = await t.http
      .post('/v1/admin/suppliers')
      .set(editor.auth)
      .send({
        name: `Brand supply ${randomUUID().slice(0, 8)}`,
        orderEmail: 'orders@brand.example',
      })
      .expect(201);

    brandSupplierId = brand.body.id;
    await t.http
      .put(`/v1/admin/suppliers/${brandSupplierId}/items`)
      .set(editor.auth)
      .send({ items: [{ fixtureId: lampFixtureId, sku: 'PATH-CU', unitPriceCents: 8000 }] })
      .expect(200);
    await t.http
      .put(`/v1/company-suppliers/${brandSupplierId}`)
      .set(s.headers)
      .send({ discountPct: 10, accountNumber: 'GLOW-42' })
      .expect(200);

    // The BOM of the signed option: 10 spots (preferred supplier), then 4 path lights (only the
    // brand supplier has them) and trenching (custom), added at the kitchen table after signing.
    await t.http
      .post(`/v1/projects/${s.projectId}/boms/${s.bomId}/lines`)
      .set(s.headers)
      .send({ fixtureId: lampFixtureId, quantity: 4 })
      .expect(201);
    await t.http
      .post(`/v1/projects/${s.projectId}/boms/${s.bomId}/lines`)
      .set(s.headers)
      .send({ description: 'Trenching, 40 ft', quantity: 1 })
      .expect(201);
  });
  afterAll(() => t.close());

  async function signProposal(): Promise<string> {
    const draft = await t.http
      .post(`/v1/projects/${s.projectId}/proposals`)
      .set(s.headers)
      .send(THREE_OPTIONS(s.bomId))
      .expect(201);
    const sent = await t.http
      .post(`/v1/proposals/${draft.body.id}/send`)
      .set(s.headers)
      .send({})
      .expect(201);

    await waitFor(async () => {
      const res = await t.http.get(`/v1/documents/${sent.body.document.id}`).set(s.headers);

      return res.body.status === 'ready' ? true : undefined;
    });
    await t.http
      .post(`/v1/public/links/${sent.body.link.url.split('/').pop()}/proposal/sign`)
      .send({ optionId: draft.body.options[0].id, signerName: 'Pat Johnson', agree: true })
      .expect(200);

    return draft.body.id as string;
  }

  function order(id: string) {
    return t.http.get(`/v1/orders/${id}`).set(s.headers).expect(200);
  }

  it("drafts one order per supplier from the signed option's BOM", async () => {
    const res = await t.http
      .post(`/v1/projects/${s.projectId}/orders/from-bom`)
      .set(s.headers)
      .send({})
      .expect(201);

    orders = res.body.orders as Order[];

    expect(orders).toHaveLength(2);

    const [main, brand] = orders as [Order, Order];

    // The preferred supplier gets what it prices; the brand supplier only the path lights.
    expect(main).toMatchObject({
      status: 'draft',
      proposalId,
      shipTo: expect.stringContaining('12 Oak Lane'),
      subtotalCents: 100_000,
      unpricedLines: 0,
    });
    expect(main.lines).toEqual([
      expect.objectContaining({ sku: 'SPOT', quantity: 10, unitPriceCents: 10_000 }),
    ]);
    expect(brand.supplier.id).toBe(brandSupplierId);
    expect(brand.lines).toEqual([
      // 10% off $80.00.
      expect.objectContaining({
        sku: 'PATH-CU',
        quantity: 4,
        unitPriceCents: 7200,
        totalCents: 28_800,
      }),
    ]);
    expect(brand.number).toBe(main.number + 1);
    expect(res.body.skipped).toEqual([
      expect.objectContaining({ description: 'Trenching, 40 ft', quantity: 1 }),
    ]);

    await t.http
      .post(`/v1/projects/${s.projectId}/orders/from-bom`)
      .set(s.headers)
      .send({})
      .expect(409)
      .expect((r) => expect(r.body.code).toBe('bom_already_ordered'));
  });

  it("waits for the client's deposit, then places the orders and moves the project to ordered", async () => {
    const [main, brand] = orders as [Order, Order];

    await t.http
      .post(`/v1/orders/${main.id}/send`)
      .set(s.headers)
      .send({ version: main.version, method: 'none' })
      .expect(409)
      .expect((r) => expect(r.body.code).toBe('deposit_not_paid'));

    const deposit = await t.http
      .post(`/v1/projects/${s.projectId}/invoices/from-proposal`)
      .set(s.headers)
      .send({ proposalId, kind: 'deposit' })
      .expect(201);

    await t.http.post(`/v1/invoices/${deposit.body.id}/issue`).set(s.headers).expect(200);
    await t.http
      .post(`/v1/invoices/${deposit.body.id}/payments`)
      .set(s.headers)
      .send({ amountCents: deposit.body.totalCents, method: 'check', reference: '1001' })
      .expect(200);

    // The preferred supplier was called; the brand supplier gets the order by email.
    const placed = await t.http
      .post(`/v1/orders/${main.id}/send`)
      .set(s.headers)
      .send({ version: main.version, method: 'none' })
      .expect(200);

    expect(placed.body).toMatchObject({ status: 'sent', sentTo: null });

    const emailed = await t.http
      .post(`/v1/orders/${brand.id}/send`)
      .set(s.headers)
      .send({ version: brand.version, note: 'Please deliver before 10 am.' })
      .expect(200);

    expect(emailed.body.sentTo).toBe('orders@brand.example');

    const email = await waitFor(async () =>
      t.email.sent.find(
        (m) => m.to === 'orders@brand.example' && m.subject.includes(`${brand.number}`),
      ),
    );

    expect(email.subject).toBe(`Purchase order ${brand.number} from Glow Landscape Lighting`);
    expect(email.text).toContain('PATH-CU');
    expect(email.text).toContain('Account: GLOW-42');
    expect(email.text).toContain('Please deliver before 10 am.');
    expect(email.replyTo).toBe('office@glow.example');

    const project = await t.http.get(`/v1/projects/${s.projectId}`).set(s.headers).expect(200);

    expect(project.body.stage).toBe('ordered');

    const pdf = await waitFor(async () => {
      const res = await t.http.get(`/v1/documents/${emailed.body.documentId}`).set(s.headers);

      return res.body.status === 'ready' ? res.body : undefined;
    });

    expect(pdf).toMatchObject({ kind: 'purchase_order', pageCount: 1 });
    orders = [placed.body as Order, emailed.body as Order];
  });

  it('records the confirmation, then what arrived, until the order is delivered', async () => {
    const brand = orders[1]!;
    const confirmed = await t.http
      .post(`/v1/orders/${brand.id}/confirm`)
      .set(s.headers)
      .send({ version: brand.version, supplierReference: 'SO-778', expectedOn: '2027-01-20' })
      .expect(200);

    expect(confirmed.body).toMatchObject({ status: 'confirmed', supplierReference: 'SO-778' });

    const lineId = brand.lines[0]!.id;
    const partly = await t.http
      .post(`/v1/orders/${brand.id}/receive`)
      .set(s.headers)
      .send({ lines: [{ lineId, receivedQuantity: 3 }] })
      .expect(200);

    expect(partly.body).toMatchObject({ status: 'confirmed', partlyReceived: true });

    await t.http
      .post(`/v1/orders/${brand.id}/receive`)
      .set(s.headers)
      .send({ lines: [{ lineId, receivedQuantity: 5 }] })
      .expect(422)
      .expect((r) => expect(r.body.code).toBe('received_too_many'));

    // The rest is checked in at the shop by someone else; whoever placed the order is told.
    const shop = newUser();

    await addMember(t, s.companyId, shop, 'admin');

    const delivered = await t.http
      .post(`/v1/orders/${brand.id}/receive`)
      .set({ ...shop.auth, 'X-Company-Id': s.companyId })
      .send({ all: true })
      .expect(200);

    expect(delivered.body).toMatchObject({ status: 'delivered', partlyReceived: false });
    expect(delivered.body.lines[0].receivedQuantity).toBe(4);

    const ownerId = await userId(t, s.owner);
    const notice = await waitFor(async () => {
      const [row] = await t.db.system((tx) =>
        tx
          .select()
          .from(notifications)
          .where(and(eq(notifications.type, 'order.delivered'), eq(notifications.userId, ownerId))),
      );

      return row;
    });

    expect(notice.title).toBe(`Order ${brand.number} from ${brand.supplier.name} has arrived`);

    await t.http
      .post(`/v1/orders/${brand.id}/cancel`)
      .set(s.headers)
      .send({ version: delivered.body.version })
      .expect(409)
      .expect((r) => expect(r.body.code).toBe('order_delivered'));

    const audit = await t.db.system((tx) =>
      tx
        .select({ action: auditEvents.action })
        .from(auditEvents)
        .where(
          and(eq(auditEvents.targetId, brand.id), eq(auditEvents.targetType, 'purchase_order')),
        ),
    );

    expect(audit.map((row) => row.action)).toEqual(
      expect.arrayContaining([
        'purchase_order.created',
        'purchase_order.sent',
        'purchase_order.confirmed',
        'purchase_order.received',
      ]),
    );

    const list = await t.http
      .get('/v1/orders')
      .query({ status: 'delivered', projectId: s.projectId })
      .set(s.headers)
      .expect(200);

    expect(list.body.items.map((o: Order) => o.id)).toEqual([brand.id]);
  });

  it('edits a draft by hand, and tells the supplier when a sent order is called off', async () => {
    const draft = await t.http
      .post(`/v1/projects/${s.projectId}/orders`)
      .set(s.headers)
      .send({
        supplierId: brandSupplierId,
        neededBy: '2027-02-01',
        lines: [
          { fixtureId: lampFixtureId, quantity: 2 },
          { description: 'Spare lamps 4W MR16', quantity: 6, unitPriceCents: 450 },
        ],
      })
      .expect(201);

    expect(draft.body.lines.map((l: OrderLine) => [l.sku, l.unitPriceCents])).toEqual([
      ['PATH-CU', 7200],
      [null, 450],
    ]);
    expect(draft.body.subtotalCents).toBe(2 * 7200 + 6 * 450);

    const lampLine = draft.body.lines[1] as OrderLine;
    const changed = await t.http
      .patch(`/v1/orders/${draft.body.id}/lines/${lampLine.id}`)
      .set(s.headers)
      .send({ quantity: 10 })
      .expect(200);

    expect(changed.body.subtotalCents).toBe(2 * 7200 + 10 * 450);

    const extraId = randomUUID();
    const added = await t.http
      .post(`/v1/orders/${draft.body.id}/lines`)
      .set(s.headers)
      .send({ id: extraId, description: 'Wire nuts (bag)', quantity: 1 })
      .expect(201);

    expect(added.body.unpricedLines).toBe(1);
    // Sending the same line again (a retry from the phone) adds nothing.
    await t.http
      .post(`/v1/orders/${draft.body.id}/lines`)
      .set(s.headers)
      .send({ id: extraId, description: 'Wire nuts (bag)', quantity: 1 })
      .expect(201)
      .expect((r) => expect(r.body.lines).toHaveLength(3));

    const sent = await t.http
      .post(`/v1/orders/${draft.body.id}/send`)
      .set(s.headers)
      .send({ version: added.body.version })
      .expect(200);

    await t.http
      .post(`/v1/orders/${draft.body.id}/lines`)
      .set(s.headers)
      .send({ description: 'Late', quantity: 1 })
      .expect(409)
      .expect((r) => expect(r.body.code).toBe('order_not_draft'));

    const cancelled = await t.http
      .post(`/v1/orders/${draft.body.id}/cancel`)
      .set(s.headers)
      .send({ version: sent.body.version, reason: 'Client changed the design' })
      .expect(200);

    expect(cancelled.body.status).toBe('cancelled');

    const email = await waitFor(async () =>
      t.email.sent.find(
        (m) =>
          m.subject === `Cancel: Purchase order ${draft.body.number} from Glow Landscape Lighting`,
      ),
    );

    expect(email.text).toContain('Client changed the design');

    // A draft can be deleted.
    const spare = await t.http
      .post(`/v1/projects/${s.projectId}/orders`)
      .set(s.headers)
      .send({ supplierId: brandSupplierId })
      .expect(201);

    await t.http.delete(`/v1/orders/${spare.body.id}`).set(s.headers).expect(204);
    await t.http.get(`/v1/orders/${spare.body.id}`).set(s.headers).expect(404);
  });

  it('lets designers draft orders but only admins place them, and hides orders from installers', async () => {
    const designer = newUser();
    const installer = newUser();

    await addMember(t, s.companyId, designer, 'designer');
    await addMember(t, s.companyId, installer, 'installer');

    const designerHeaders = { ...designer.auth, 'X-Company-Id': s.companyId };
    const draft = await t.http
      .post(`/v1/projects/${s.projectId}/orders`)
      .set(designerHeaders)
      .send({ supplierId: brandSupplierId, lines: [{ description: 'Stakes', quantity: 4 }] })
      .expect(201);

    await t.http
      .post(`/v1/orders/${draft.body.id}/send`)
      .set(designerHeaders)
      .send({ version: draft.body.version, method: 'none' })
      .expect(403);
    await t.http
      .get(`/v1/orders/${draft.body.id}`)
      .set({ ...installer.auth, 'X-Company-Id': s.companyId })
      .expect(403);

    const main = await order(orders[0]!.id);

    expect(main.body.status).toBe('sent');
  });
});
