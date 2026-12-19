import { randomUUID } from 'node:crypto';

import { sql } from 'drizzle-orm';

import { auditEvents } from '../src/database/schema/index.js';
import { createTestApp, newUser, setPlatformRole, type TestApp, type TestUser } from './helpers.js';

describe('fixture catalog', () => {
  let t: TestApp;
  let editor: TestUser;
  let contractor: TestUser;
  let brandId: string;
  // Names are unique per run, so tests stay independent of other suites' catalog rows.
  const run = randomUUID().slice(0, 8);

  beforeAll(async () => {
    t = await createTestApp();
    editor = newUser();
    contractor = newUser();
    await setPlatformRole(t, editor, 'catalog_editor');

    const brand = await t.http
      .post('/v1/admin/catalog/brands')
      .set(editor.auth)
      .send({ name: `Lumen Ridge ${run}`, website: 'https://lumenridge.example' })
      .expect(201);

    brandId = brand.body.id;

    for (const [model, name, fixtureType, beamType] of [
      ['PATH-1', `${run} Mushroom path light`, 'path', 'downward'],
      ['SPOT-1', `${run} Brass bullet spot`, 'spot', 'narrow_flood'],
      ['WELL-1', `${run} Composite well light`, 'well', 'flood'],
    ]) {
      await t.http
        .post('/v1/admin/catalog/fixtures')
        .set(editor.auth)
        .send({
          brandId,
          model,
          name,
          fixtureType,
          beamType,
          beamAngleDeg: 60,
          lumens: 300,
          wattage: 4.5,
          colorTempK: 2700,
          renderHints: { lightColor: 'warm white', intensity: 0.7 },
        })
        .expect(201);
    }
  });
  afterAll(() => t.close());

  it('lets any signed-in user browse and search the catalog', async () => {
    const brands = await t.http.get('/v1/catalog/brands').set(contractor.auth).expect(200);

    expect(brands.body.map((b: { name: string }) => b.name)).toContain(`Lumen Ridge ${run}`);

    const spots = await t.http
      .get(`/v1/catalog/fixtures?brandId=${brandId}&fixtureType=spot`)
      .set(contractor.auth)
      .expect(200);

    expect(spots.body.items).toHaveLength(1);
    expect(spots.body.items[0]).toMatchObject({
      model: 'SPOT-1',
      beamType: 'narrow_flood',
      brand: { id: brandId, name: `Lumen Ridge ${run}` },
      renderHints: { lightColor: 'warm white', intensity: 0.7 },
    });

    const byModel = await t.http
      .get(`/v1/catalog/fixtures?brandId=${brandId}&q=well-1`)
      .set(contractor.auth)
      .expect(200);

    expect(byModel.body.items.map((f: { model: string }) => f.model)).toEqual(['WELL-1']);
  });

  it('pages through fixtures in name order', async () => {
    const first = await t.http
      .get(`/v1/catalog/fixtures?brandId=${brandId}&limit=2`)
      .set(contractor.auth)
      .expect(200);
    const second = await t.http
      .get(`/v1/catalog/fixtures?brandId=${brandId}&limit=2&cursor=${first.body.nextCursor}`)
      .set(contractor.auth)
      .expect(200);
    const names = [...first.body.items, ...second.body.items].map((f: { name: string }) => f.name);

    expect(names).toEqual([
      `${run} Brass bullet spot`,
      `${run} Composite well light`,
      `${run} Mushroom path light`,
    ]);
    expect(second.body.nextCursor).toBeNull();
  });

  it('retires a fixture instead of deleting it, and audits staff edits', async () => {
    const list = await t.http
      .get(`/v1/catalog/fixtures?brandId=${brandId}&fixtureType=well`)
      .set(contractor.auth)
      .expect(200);
    const well = list.body.items[0];

    await t.http
      .patch(`/v1/admin/catalog/fixtures/${well.id}`)
      .set(editor.auth)
      .send({ version: 1, active: false, lumens: 350 })
      .expect(200);

    const after = await t.http
      .get(`/v1/catalog/fixtures?brandId=${brandId}`)
      .set(contractor.auth)
      .expect(200);

    expect(after.body.items.map((f: { model: string }) => f.model)).not.toContain('WELL-1');

    const admin = await t.http
      .get(`/v1/admin/catalog/fixtures?brandId=${brandId}&includeInactive=true`)
      .set(editor.auth)
      .expect(200);

    expect(admin.body.items).toHaveLength(3);

    const events = await t.db.system((tx) =>
      tx
        .select()
        .from(auditEvents)
        .where(sql`${auditEvents.targetId} = ${well.id}`),
    );

    expect(events.map((e) => e.action).sort()).toEqual([
      'catalog.fixture_created',
      'catalog.fixture_updated',
    ]);
    expect(events.every((e) => e.companyId === null)).toBe(true);
    expect(events.find((e) => e.action === 'catalog.fixture_updated')!.changes).toEqual({
      active: { from: true, to: false },
      lumens: { from: 300, to: 350 },
    });
  });

  it('refuses duplicate models and brands', async () => {
    const dup = await t.http
      .post('/v1/admin/catalog/fixtures')
      .set(editor.auth)
      .send({ brandId, model: 'PATH-1', name: 'Copy', fixtureType: 'path' })
      .expect(409);

    expect(dup.body.code).toBe('fixture_exists');

    const brand = await t.http
      .post('/v1/admin/catalog/brands')
      .set(editor.auth)
      .send({ name: `Lumen Ridge ${run}` })
      .expect(409);

    expect(brand.body.code).toBe('brand_exists');
  });

  it('keeps catalog editing for Nechtr staff', async () => {
    const res = await t.http
      .post('/v1/admin/catalog/brands')
      .set(contractor.auth)
      .send({ name: 'Sneaky' })
      .expect(403);

    expect(res.body.code).toBe('platform_role_required');
  });

  it('validates specs', async () => {
    const res = await t.http
      .post('/v1/admin/catalog/fixtures')
      .set(editor.auth)
      .send({
        brandId,
        model: 'BAD',
        name: 'Bad',
        fixtureType: 'laser',
        colorTempK: 50,
        renderHints: { intensity: 3 },
      })
      .expect(422);

    expect(res.body.errors.map((e: { field: string }) => e.field).sort()).toEqual([
      'colorTempK',
      'fixtureType',
      'renderHints',
    ]);
  });

  it('keeps electrical specs: voltage range on fixtures, taps and wire gauge on accessories', async () => {
    const fixture = await t.http
      .post('/v1/admin/catalog/fixtures')
      .set(editor.auth)
      .send({
        brandId,
        model: 'LED-9-15',
        name: 'LED path',
        fixtureType: 'path',
        minVoltage: 9,
        maxVoltage: 15,
      })
      .expect(201);

    expect(fixture.body).toMatchObject({ minVoltage: 9, maxVoltage: 15 });

    const inverted = await t.http
      .patch(`/v1/admin/catalog/fixtures/${fixture.body.id}`)
      .set(editor.auth)
      .send({ version: 1, minVoltage: 16 })
      .expect(422);

    expect(inverted.body.errors[0].field).toBe('minVoltage');

    const transformer = await t.http
      .post('/v1/admin/catalog/accessories')
      .set(editor.auth)
      .send({
        brandId,
        model: 'TR-600',
        name: '600 W',
        kind: 'transformer',
        capacityW: 600,
        tapsV: [12, 13, 14, 15, 16],
      })
      .expect(201);

    expect(transformer.body).toMatchObject({ tapsV: [12, 13, 14, 15, 16], gaugeAwg: null });

    await t.http
      .post('/v1/admin/catalog/accessories')
      .set(editor.auth)
      .send({ brandId, model: 'W11', name: '11 gauge?', kind: 'wire', unit: 'ft', gaugeAwg: 11 })
      .expect(422);
  });
});
