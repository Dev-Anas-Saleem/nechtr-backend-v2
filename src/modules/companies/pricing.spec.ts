import { priceJob, type PricingSettings } from './pricing.js';

const SETTINGS: PricingSettings = {
  laborRateCents: 8500,
  markupPercent: 35,
  taxRatePercent: 8.25,
  taxLabor: false,
  depositPercent: 50,
};

describe('priceJob', () => {
  it('marks up materials, adds labor, taxes materials only, and takes a deposit', () => {
    expect(priceJob({ materialCostCents: 100_000, laborHours: 6 }, SETTINGS)).toEqual({
      materialCostCents: 100_000,
      markupCents: 35_000,
      materialsCents: 135_000,
      laborCents: 51_000,
      subtotalCents: 186_000,
      discountCents: 0,
      taxCents: 11_138, // 8.25% of 1,350.00 = 111.375, rounded half up
      totalCents: 197_138,
      depositCents: 98_569,
    });
  });

  it('taxes labor when the company says so', () => {
    const price = priceJob(
      { materialCostCents: 0, laborHours: 2 },
      { ...SETTINGS, taxLabor: true },
    );

    expect(price.taxCents).toBe(1403); // 8.25% of 170.00 = 14.025
  });

  it('takes the discount off before tax, in proportion to what is taxable', () => {
    const price = priceJob(
      { materialCostCents: 100_000, laborHours: 6, discountCents: 18_600 },
      SETTINGS,
    );

    // 10% off the subtotal, so tax is 10% lower too.
    expect(price.taxCents).toBe(10_024);
    expect(price.totalCents).toBe(186_000 - 18_600 + 10_024);
  });

  it('never discounts below zero and treats an empty job as free', () => {
    expect(
      priceJob({ materialCostCents: 1000, laborHours: 0, discountCents: 5000 }, SETTINGS),
    ).toMatchObject({ discountCents: 1350, totalCents: 0, depositCents: 0 });
    expect(priceJob({ materialCostCents: 0, laborHours: 0 }, SETTINGS).totalCents).toBe(0);
  });
});
