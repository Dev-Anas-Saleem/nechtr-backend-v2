import { sellableQuantity } from './order-quantity.js';

describe('sellableQuantity', () => {
  it('keeps a quantity the supplier sells', () => {
    expect(sellableQuantity(7, { minQuantity: 1, orderMultiple: 1 })).toBe(7);
    expect(sellableQuantity(500, { minQuantity: 250, orderMultiple: 250 })).toBe(500);
  });

  it('rounds up to whole packs', () => {
    expect(sellableQuantity(600, { minQuantity: 250, orderMultiple: 250 })).toBe(750);
  });

  it('raises to the minimum, itself rounded up to a pack', () => {
    expect(sellableQuantity(1, { minQuantity: 6, orderMultiple: 1 })).toBe(6);
    expect(sellableQuantity(1, { minQuantity: 10, orderMultiple: 4 })).toBe(12);
  });
});
