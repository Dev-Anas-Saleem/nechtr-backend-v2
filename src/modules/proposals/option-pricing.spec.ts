import type { BomDto, BomLineDto } from '../bom/boms.dto.js';
import type { PricingSettings } from '../companies/pricing.js';
import type { SupplierQuoteDto } from '../suppliers/suppliers.dto.js';
import { priceOption } from './option-pricing.js';

const SETTINGS: PricingSettings = {
  laborRateCents: 8500,
  markupPercent: 35,
  taxRatePercent: 8.25,
  taxLabor: false,
  depositPercent: 50,
};

function line(values: Partial<BomLineDto>): BomLineDto {
  return {
    id: 'line',
    itemType: 'fixture',
    fixture: null,
    accessory: null,
    description: null,
    quantity: 1,
    unit: 'each',
    source: 'design',
    ruleId: null,
    explanation: null,
    notes: null,
    version: 1,
    ...values,
  };
}

const BOM = {
  lines: [
    line({
      id: 'spots',
      quantity: 8,
      fixture: {
        id: 'f1',
        brandName: 'Kichler',
        model: '15384',
        name: 'Brass bullet spot',
        fixtureType: 'spot',
        wattage: 4,
        active: true,
      },
    }),
    line({
      id: 'spoken',
      source: 'voice',
      quantity: 2,
      fixture: {
        id: 'f1',
        brandName: 'Kichler',
        model: '15384',
        name: 'Brass bullet spot',
        fixtureType: 'spot',
        wattage: 4,
        active: true,
      },
    }),
    line({ id: 'dropped', quantity: 0, description: 'Left out' }),
    line({ id: 'timer', itemType: 'custom', description: 'Smart timer setup', quantity: 1 }),
  ],
} as unknown as BomDto;

const QUOTE = { subtotalCents: 100_000, missingLineIds: [] } as unknown as SupplierQuoteDto;

describe('priceOption', () => {
  it("lists the BOM's lines, the same part once, and prices them at the best supplier", () => {
    const option = priceOption(
      { materialCostCents: null, laborHours: 6, discountCents: 0, bom: { bom: BOM, quote: QUOTE } },
      SETTINGS,
    );

    expect(option.items).toEqual([
      { name: 'Brass bullet spot', detail: 'Kichler 15384', quantity: 10, unit: 'each' },
      { name: 'Smart timer setup', detail: null, quantity: 1, unit: 'each' },
    ]);
    expect(option.materialCostSource).toBe('bom');
    expect(option.price).toMatchObject({ materialsCents: 135_000, totalCents: 197_138 });
  });

  it('prefers a cost typed in by hand', () => {
    const option = priceOption(
      {
        materialCostCents: 50_000,
        laborHours: 0,
        discountCents: 0,
        bom: { bom: BOM, quote: QUOTE },
      },
      SETTINGS,
    );

    expect(option.materialCostSource).toBe('manual');
    expect(option.price.materialCostCents).toBe(50_000);
  });

  it('counts catalog lines as unpriced when no supplier prices the BOM', () => {
    const option = priceOption(
      {
        materialCostCents: null,
        laborHours: 2,
        discountCents: 0,
        bom: { bom: BOM, quote: undefined },
      },
      SETTINGS,
    );

    expect(option).toMatchObject({ materialCostSource: 'none', unpricedLines: 2 });
    expect(option.price.totalCents).toBe(17_000);
  });

  it('prices labor alone without a BOM', () => {
    const option = priceOption(
      { materialCostCents: null, laborHours: 4, discountCents: 0 },
      SETTINGS,
    );

    expect(option).toMatchObject({ items: [], materialCostSource: 'none', unpricedLines: 0 });
    expect(option.price.laborCents).toBe(34_000);
  });
});
