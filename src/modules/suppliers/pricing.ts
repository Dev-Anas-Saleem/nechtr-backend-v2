/** A BOM line as pricing sees it. Custom lines have neither id. */
export interface PricingLine {
  lineId: string;
  fixtureId: string | null;
  accessoryId: string | null;
  quantity: number;
}

export interface PriceListItem {
  sku: string;
  unitPriceCents: number;
}

export interface PricedLine {
  lineId: string;
  sku: string | null;
  unitPriceCents: number | null;
  netUnitPriceCents: number | null;
  totalCents: number | null;
}

export interface PricedBom {
  lines: PricedLine[];
  /** At list prices. */
  listSubtotalCents: number;
  /** After the company's discount. */
  subtotalCents: number;
  /** Catalog lines this supplier has no price for. Custom lines are never priced. */
  missingLineIds: string[];
}

export function priceKey(fixtureId: string | null, accessoryId: string | null): string | null {
  if (fixtureId) {
    return `f:${fixtureId}`;
  }

  return accessoryId ? `a:${accessoryId}` : null;
}

/** A list price less the company's discount, rounded to the cent per unit. */
export function netPriceCents(listPriceCents: number, discountPct: number): number {
  return Math.round(listPriceCents * (1 - discountPct / 100));
}

/**
 * Prices a BOM against one supplier's list with the company's discount. Net unit prices round
 * to the cent, then multiply by quantity, so a line total always equals unit × quantity on paper.
 */
export function priceBom(
  lines: PricingLine[],
  priceList: Map<string, PriceListItem>,
  discountPct: number,
): PricedBom {
  const priced: PricedLine[] = [];
  const missingLineIds: string[] = [];
  let listSubtotalCents = 0;
  let subtotalCents = 0;

  for (const line of lines) {
    const key = priceKey(line.fixtureId, line.accessoryId);
    const item = key ? priceList.get(key) : undefined;

    if (!item) {
      if (key && line.quantity > 0) {
        missingLineIds.push(line.lineId);
      }

      priced.push({
        lineId: line.lineId,
        sku: null,
        unitPriceCents: null,
        netUnitPriceCents: null,
        totalCents: null,
      });
      continue;
    }

    const net = netPriceCents(item.unitPriceCents, discountPct);
    const total = net * line.quantity;

    listSubtotalCents += item.unitPriceCents * line.quantity;
    subtotalCents += total;
    priced.push({
      lineId: line.lineId,
      sku: item.sku,
      unitPriceCents: item.unitPriceCents,
      netUnitPriceCents: net,
      totalCents: total,
    });
  }

  return { lines: priced, listSubtotalCents, subtotalCents, missingLineIds };
}
