import { planOrders, subtotalOf, type OrderableLine, type SupplierPrices } from './order-split.js';

function line(id: string, overrides: Partial<OrderableLine> = {}): OrderableLine {
  return {
    bomLineId: id,
    itemType: 'fixture',
    fixtureId: `fixture-${id}`,
    accessoryId: null,
    description: `Fixture ${id}`,
    quantity: 2,
    unit: 'each',
    ...overrides,
  };
}

function prices(supplierId: string, entries: Record<string, number>): SupplierPrices {
  return {
    supplierId,
    prices: new Map(
      Object.entries(entries).map(([id, cents]) => [
        id,
        { sku: `${supplierId}-${id}`, netUnitPriceCents: cents },
      ]),
    ),
  };
}

describe('planOrders', () => {
  it('sends everything to the best supplier that prices it', () => {
    const plan = planOrders(
      [line('a'), line('b')],
      [prices('best', { a: 1000, b: 500 }), prices('other', { a: 900, b: 400 })],
    );

    expect([...plan.orders.keys()]).toEqual(['best']);
    expect(plan.orders.get('best')!.map((l) => l.totalCents)).toEqual([2000, 1000]);
  });

  it('only gives a second supplier what the first cannot supply', () => {
    const plan = planOrders(
      [line('a'), line('brass'), line('b')],
      [prices('best', { a: 1000, b: 500 }), prices('brand', { brass: 7000, a: 1 })],
    );

    expect(plan.orders.get('best')!.map((l) => l.bomLineId)).toEqual(['a', 'b']);
    expect(plan.orders.get('brand')!.map((l) => l.bomLineId)).toEqual(['brass']);
    expect(plan.orders.get('brand')![0]).toMatchObject({
      sku: 'brand-brass',
      unitPriceCents: 7000,
      totalCents: 14000,
    });
  });

  it('puts lines nobody prices on the best order without a price, and skips custom lines', () => {
    const plan = planOrders(
      [
        line('a'),
        line('mystery'),
        line('trench', { itemType: 'custom', fixtureId: null, description: 'Trenching' }),
        line('zero', { quantity: 0 }),
      ],
      [prices('best', { a: 1000 })],
    );

    expect(plan.orders.get('best')!.map((l) => [l.bomLineId, l.unitPriceCents])).toEqual([
      ['a', 1000],
      ['mystery', null],
    ]);
    expect(plan.skipped.map((l) => l.bomLineId)).toEqual(['trench']);
  });

  it('sends every catalog line to one supplier when asked, priced or not', () => {
    const plan = planOrders(
      [line('a'), line('b')],
      [prices('best', { a: 1000, b: 500 }), prices('chosen', { b: 450 })],
      'chosen',
    );

    expect([...plan.orders.keys()]).toEqual(['chosen']);
    expect(plan.orders.get('chosen')!.map((l) => l.unitPriceCents)).toEqual([null, 450]);
  });

  it('skips everything when there is no supplier at all', () => {
    const plan = planOrders([line('a')], []);

    expect(plan.orders.size).toBe(0);
    expect(plan.skipped).toHaveLength(1);
  });

  it('adds up only priced lines', () => {
    expect(subtotalOf([{ totalCents: 100 }, { totalCents: null }, { totalCents: 250 }])).toBe(350);
  });
});
