import { priceBom, type PriceListItem } from './pricing.js';

describe('priceBom', () => {
  const list = new Map<string, PriceListItem>([
    ['f:spot', { sku: 'S-1', unitPriceCents: 8999 }],
    ['a:wire', { sku: 'W-12', unitPriceCents: 45 }],
  ]);

  it('applies the discount per unit and adds up', () => {
    const result = priceBom(
      [
        { lineId: '1', fixtureId: 'spot', accessoryId: null, quantity: 12 },
        { lineId: '2', fixtureId: null, accessoryId: 'wire', quantity: 500 },
      ],
      list,
      10,
    );

    expect(result.lines).toEqual([
      { lineId: '1', sku: 'S-1', unitPriceCents: 8999, netUnitPriceCents: 8099, totalCents: 97188 },
      { lineId: '2', sku: 'W-12', unitPriceCents: 45, netUnitPriceCents: 41, totalCents: 20500 },
    ]);
    expect(result.listSubtotalCents).toBe(12 * 8999 + 500 * 45);
    expect(result.subtotalCents).toBe(97188 + 20500);
    expect(result.missingLineIds).toEqual([]);
  });

  it('flags catalog lines without a price, but not custom or zero lines', () => {
    const result = priceBom(
      [
        { lineId: 'a', fixtureId: 'path', accessoryId: null, quantity: 2 },
        { lineId: 'b', fixtureId: null, accessoryId: null, quantity: 1 },
        { lineId: 'c', fixtureId: null, accessoryId: 'stake', quantity: 0 },
      ],
      list,
      0,
    );

    expect(result.missingLineIds).toEqual(['a']);
    expect(result.subtotalCents).toBe(0);
    expect(result.lines.every((line) => line.totalCents === null)).toBe(true);
  });
});
