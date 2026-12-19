import type { ProposalItem, ProposalPrice } from '../../database/schema/index.js';
import type { BomDto } from '../bom/boms.dto.js';
import { priceJob, type PricingSettings } from '../companies/pricing.js';
import type { SupplierQuoteDto } from '../suppliers/suppliers.dto.js';
import type { MaterialCostSource } from './proposals.dto.js';

export interface OptionPricingInput {
  /** Typed in by hand; null to price the BOM. */
  materialCostCents: number | null;
  laborHours: number;
  discountCents: number;
  /** The option's BOM and its best supplier quote, when it has one. */
  bom?: { bom: BomDto; quote: SupplierQuoteDto | undefined };
}

export interface PricedOption {
  items: ProposalItem[];
  price: ProposalPrice;
  materialCostSource: MaterialCostSource;
  unpricedLines: number;
}

/**
 * What one option shows and costs. Items are the BOM's lines with a quantity, the same part
 * added twice shown once; the material cost
 * is the hand-typed one, else the BOM at its best supplier, else zero. The price then follows
 * the company's pricing settings (markup, labor rate, tax, deposit).
 */
export function priceOption(input: OptionPricingInput, settings: PricingSettings): PricedOption {
  const lines = input.bom?.bom.lines.filter((line) => line.quantity > 0) ?? [];
  const items: ProposalItem[] = [];

  // The same part from the design and from a spoken list is one line to the client.
  for (const line of lines) {
    const item = line.fixture ?? line.accessory;
    const name = item?.name ?? line.description ?? 'Item';
    const detail = item ? `${item.brandName} ${item.model}` : null;
    const same = items.find((i) => i.name === name && i.detail === detail && i.unit === line.unit);

    if (same) {
      same.quantity += line.quantity;
    } else {
      items.push({ name, detail, quantity: line.quantity, unit: line.unit });
    }
  }

  const quote = input.bom?.quote;
  const catalogLines = lines.filter((line) => line.fixture || line.accessory).length;
  let materialCostCents = 0;
  let materialCostSource: MaterialCostSource = 'none';
  let unpricedLines = input.bom ? catalogLines : 0;

  if (input.materialCostCents !== null) {
    materialCostCents = input.materialCostCents;
    materialCostSource = 'manual';
    unpricedLines = 0;
  } else if (quote) {
    materialCostCents = quote.subtotalCents;
    materialCostSource = 'bom';
    unpricedLines = quote.missingLineIds.length;
  }

  return {
    items,
    price: priceJob(
      {
        materialCostCents,
        laborHours: input.laborHours,
        discountCents: input.discountCents,
      },
      settings,
    ),
    materialCostSource,
    unpricedLines,
  };
}
