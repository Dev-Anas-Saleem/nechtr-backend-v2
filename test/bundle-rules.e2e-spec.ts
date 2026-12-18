import { randomUUID } from 'node:crypto';

import {
  addMember,
  createCompany,
  createTestApp,
  newUser,
  setPlatformRole,
  type TestApp,
  type TestUser,
} from './helpers.js';

interface Line {
  accessory: { id: string };
  ruleId: string;
  quantity: number;
  explanation: string;
}

interface Rule {
  id: string;
  scope: string;
  inEffect: boolean;
  version: number;
}

describe('accessories and bundle rules', () => {
  let t: TestApp;
  let editor: TestUser;
  let owner: TestUser;
  let designer: TestUser;
  let companyId: string;
  let brandId: string;
  const ids = {} as Record<
    'spot' | 'connector' | 'wire' | 'tx' | 'connectorRule' | 'txRule',
    string
  >;
  const run = randomUUID().slice(0, 8);

  function as(user: TestUser) {
    return { ...user.auth, 'X-Company-Id': companyId };
  }

  async function preview(quantity = 12): Promise<Line[]> {
    const res = await t.http
      .post('/v1/bom/bundle-preview')
      .set(as(owner))
      .send({ fixtures: [{ fixtureId: ids.spot, quantity }] })
      .expect(200);

    return res.body as Line[];
  }

  beforeAll(async () => {
    t = await createTestApp();
    editor = newUser();
    owner = newUser();
    designer = newUser();
    await setPlatformRole(t, editor, 'catalog_editor');
    companyId = await createCompany(t, owner);
    await addMember(t, companyId, designer, 'designer');

    const brand = await t.http
      .post('/v1/admin/catalog/brands')
      .set(editor.auth)
      .send({ name: `Bundle Brand ${run}` })
      .expect(201);

    brandId = brand.body.id;

    const spot = await t.http
      .post('/v1/admin/catalog/fixtures')
      .set(editor.auth)
      .send({ brandId, model: 'SP', name: `${run} spot`, fixtureType: 'spot', wattage: 10 })
      .expect(201);

    ids.spot = spot.body.id;

    for (const [key, body] of [
      ['connector', { model: 'CN', name: `${run} connector`, kind: 'connector' }],
      ['wire', { model: 'W12', name: `${run} 12/2 wire`, kind: 'wire', unit: 'ft', packSize: 250 }],
      [
        'tx',
        { model: 'TX300', name: `${run} 300 W transformer`, kind: 'transformer', capacityW: 300 },
      ],
    ] as const) {
      const res = await t.http
        .post('/v1/admin/catalog/accessories')
        .set(editor.auth)
        .send({ brandId, ...body })
        .expect(201);

      ids[key] = res.body.id;
    }

    // Defaults are global, so these only touch this run's fixture.
    const connector = await t.http
      .post('/v1/admin/bundle-rules')
      .set(editor.auth)
      .send({
        name: 'Connector per fixture',
        fixtureId: ids.spot,
        accessoryId: ids.connector,
        mode: 'per_fixture',
      })
      .expect(201);
    const transformer = await t.http
      .post('/v1/admin/bundle-rules')
      .set(editor.auth)
      .send({ name: 'Transformer', fixtureId: ids.spot, accessoryId: ids.tx, mode: 'per_watts' })
      .expect(201);

    ids.connectorRule = connector.body.id;
    ids.txRule = transformer.body.id;
  });
  afterAll(() => t.close());

  it('lists and filters accessories for any signed-in user', async () => {
    const res = await t.http
      .get('/v1/catalog/accessories')
      .query({ kind: 'transformer', q: run })
      .set(owner.auth)
      .expect(200);

    expect(res.body.items).toHaveLength(1);
    expect(res.body.items[0]).toMatchObject({ model: 'TX300', capacityW: 300, unit: 'each' });

    await t.http
      .post('/v1/admin/catalog/accessories')
      .set(editor.auth)
      .send({ brandId, model: 'TX300', name: 'again', kind: 'transformer' })
      .expect(409);
    await t.http
      .post('/v1/admin/catalog/accessories')
      .set(owner.auth)
      .send({ brandId, model: 'NOPE', name: 'nope', kind: 'other' })
      .expect(403);
  });

  it("applies Nechtr's defaults", async () => {
    const defaults = await t.http.get('/v1/admin/bundle-rules').set(editor.auth).expect(200);

    expect(defaults.body.find((r: Rule) => r.id === ids.txRule)).toMatchObject({
      loadFactor: 0.8,
      inEffect: true,
    });

    const lines = await preview();

    expect(lines).toEqual([
      expect.objectContaining({
        accessory: expect.objectContaining({ id: ids.connector }),
        quantity: 12,
        explanation: '1 per fixture × 12 fixtures',
      }),
      expect.objectContaining({
        accessory: expect.objectContaining({ id: ids.tx }),
        quantity: 1,
      }),
    ]);

    // 30 × 10 W = 300 W, more than one transformer carries at 80%.
    expect((await preview(30)).find((l) => l.ruleId === ids.txRule)!.quantity).toBe(2);
  });

  it('lets a company replace a default and add its own rules', async () => {
    const replacement = await t.http
      .post('/v1/bom/bundle-rules')
      .set(as(owner))
      .send({
        name: 'Two connectors',
        fixtureId: ids.spot,
        accessoryId: ids.connector,
        mode: 'per_fixture',
        quantity: 2,
        replacesRuleId: ids.connectorRule,
      })
      .expect(201);

    await t.http
      .post('/v1/bom/bundle-rules')
      .set(as(owner))
      .send({
        name: 'Wire',
        fixtureType: 'spot',
        accessoryId: ids.wire,
        mode: 'per_fixture',
        quantity: 25,
      })
      .expect(201);

    const again = await t.http
      .post('/v1/bom/bundle-rules')
      .set(as(owner))
      .send({
        name: 'Again',
        accessoryId: ids.connector,
        mode: 'per_fixture',
        replacesRuleId: ids.connectorRule,
      })
      .expect(409);

    expect(again.body.code).toBe('default_already_replaced');

    const lines = await preview();
    const byAccessory = new Map(lines.map((l) => [l.accessory.id, l]));

    expect(byAccessory.get(ids.connector)).toMatchObject({
      ruleId: replacement.body.id,
      quantity: 24,
    });
    expect(byAccessory.get(ids.wire)!.quantity).toBe(500);

    const list = await t.http.get('/v1/bom/bundle-rules').set(as(designer)).expect(200);
    const rules = new Map((list.body as Rule[]).map((r) => [r.id, r]));

    expect(rules.get(ids.connectorRule)).toMatchObject({ scope: 'nechtr', inEffect: false });
    expect(rules.get(replacement.body.id)).toMatchObject({ scope: 'company', inEffect: true });
  });

  it('switches a default off with an inactive replacement', async () => {
    await t.http
      .post('/v1/bom/bundle-rules')
      .set(as(owner))
      .send({
        name: 'We bring our own transformers',
        accessoryId: ids.tx,
        mode: 'per_watts',
        replacesRuleId: ids.txRule,
        active: false,
      })
      .expect(201);

    expect((await preview()).some((l) => l.accessory.id === ids.tx)).toBe(false);
  });

  it('keeps defaults read-only and checks versions', async () => {
    const forbidden = await t.http
      .patch(`/v1/bom/bundle-rules/${ids.connectorRule}`)
      .set(as(owner))
      .send({ quantity: 5, version: 1 })
      .expect(403);

    expect(forbidden.body.code).toBe('default_rule_read_only');

    const created = await t.http
      .post('/v1/bom/bundle-rules')
      .set(as(owner))
      .send({ name: 'Hubs', accessoryId: ids.connector, mode: 'per_group', groupSize: 6 })
      .expect(201);
    const updated = await t.http
      .patch(`/v1/bom/bundle-rules/${created.body.id}`)
      .set(as(owner))
      .send({ groupSize: 4, version: 1 })
      .expect(200);

    expect(updated.body).toMatchObject({ groupSize: 4, version: 2 });
    await t.http
      .patch(`/v1/bom/bundle-rules/${created.body.id}`)
      .set(as(owner))
      .send({ groupSize: 3, version: 1 })
      .expect(409);
    await t.http.delete(`/v1/bom/bundle-rules/${created.body.id}`).set(as(owner)).expect(204);
    await t.http.delete(`/v1/bom/bundle-rules/${created.body.id}`).set(as(owner)).expect(404);
  });

  it('refuses rules that cannot work', async () => {
    const noCapacity = await t.http
      .post('/v1/bom/bundle-rules')
      .set(as(owner))
      .send({ name: 'x', accessoryId: ids.connector, mode: 'per_watts' })
      .expect(422);

    expect(noCapacity.body.code).toBe('accessory_has_no_capacity');

    const noGroup = await t.http
      .post('/v1/bom/bundle-rules')
      .set(as(owner))
      .send({ name: 'x', accessoryId: ids.connector, mode: 'per_group' })
      .expect(422);

    expect(noGroup.body.code).toBe('group_size_required');

    const both = await t.http
      .post('/v1/bom/bundle-rules')
      .set(as(owner))
      .send({
        name: 'x',
        accessoryId: ids.connector,
        mode: 'per_fixture',
        fixtureId: ids.spot,
        fixtureType: 'spot',
      })
      .expect(422);

    expect(both.body.code).toBe('rule_target_ambiguous');
  });

  it('lets only company admins change rules', async () => {
    await t.http
      .post('/v1/bom/bundle-rules')
      .set(as(designer))
      .send({ name: 'x', accessoryId: ids.connector, mode: 'per_fixture' })
      .expect(403);
  });

  it("keeps a company's rules to itself", async () => {
    const other = newUser();
    const otherCompany = await createCompany(t, other, 'Other Co');
    const res = await t.http
      .post('/v1/bom/bundle-preview')
      .set({ ...other.auth, 'X-Company-Id': otherCompany })
      .send({ fixtures: [{ fixtureId: ids.spot, quantity: 12 }] })
      .expect(200);

    expect((res.body as Line[]).map((l) => [l.ruleId, l.quantity])).toEqual([
      [ids.connectorRule, 12],
      [ids.txRule, 1],
    ]);
  });
});
