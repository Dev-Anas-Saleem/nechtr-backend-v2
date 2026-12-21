/** A BOM line as ordering sees it. */
export interface OrderableLine {
  bomLineId: string;
  itemType: 'fixture' | 'accessory' | 'custom';
  fixtureId: string | null;
  accessoryId: string | null;
  description: string;
  quantity: number;
  unit: string;
}

/** One supplier's prices for the BOM, best supplier first (preferred, most complete, cheapest). */
export interface SupplierPrices {
  supplierId: string;
  /** BOM line id → the supplier's part number and net unit price. */
  prices: Map<string, { sku: string; netUnitPriceCents: number }>;
}

export interface PlannedLine extends OrderableLine {
  sku: string | null;
  unitPriceCents: number | null;
  totalCents: number | null;
}

export interface OrderPlan {
  /** Supplier id → its lines, in the order of the suppliers given. */
  orders: Map<string, PlannedLine[]>;
  /** Custom lines (work, or parts with no catalog entry): left for the office to order by hand. */
  skipped: OrderableLine[];
}

/**
 * Splits a BOM into one order per supplier with as few suppliers as possible: every line goes to
 * the best supplier that has a price for it, so a second supplier only gets what the first can't
 * supply (another brand, usually). Lines nobody prices go on the best supplier's order without a
 * price, to be quoted, rather than being forgotten. With `onlySupplierId`, everything goes there.
 */
export function planOrders(
  lines: OrderableLine[],
  suppliers: SupplierPrices[],
  onlySupplierId?: string,
): OrderPlan {
  const orders = new Map<string, PlannedLine[]>();
  const skipped: OrderableLine[] = [];
  const candidates = onlySupplierId
    ? suppliers.filter((supplier) => supplier.supplierId === onlySupplierId)
    : suppliers;
  const fallback = onlySupplierId ?? candidates[0]?.supplierId;

  for (const line of lines) {
    if (line.quantity <= 0) {
      continue;
    }

    if (line.itemType === 'custom') {
      skipped.push(line);
      continue;
    }

    const supplier = candidates.find((candidate) => candidate.prices.has(line.bomLineId));
    const supplierId = supplier?.supplierId ?? fallback;

    if (!supplierId) {
      skipped.push(line);
      continue;
    }

    const price = supplier?.prices.get(line.bomLineId);
    const planned: PlannedLine = {
      ...line,
      sku: price?.sku ?? null,
      unitPriceCents: price?.netUnitPriceCents ?? null,
      totalCents: price ? price.netUnitPriceCents * line.quantity : null,
    };

    orders.set(supplierId, [...(orders.get(supplierId) ?? []), planned]);
  }

  // Keep the suppliers' order (best first), not the order lines happened to arrive in.
  const ordered = new Map<string, PlannedLine[]>();

  for (const id of [onlySupplierId, ...suppliers.map((supplier) => supplier.supplierId)]) {
    if (id && orders.has(id) && !ordered.has(id)) {
      ordered.set(id, orders.get(id)!);
    }
  }

  return { orders: ordered, skipped };
}

/** Sum of the priced lines. */
export function subtotalOf(lines: Array<{ totalCents: number | null }>): number {
  return lines.reduce((sum, line) => sum + (line.totalCents ?? 0), 0);
}
