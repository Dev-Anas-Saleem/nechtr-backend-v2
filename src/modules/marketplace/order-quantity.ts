/** How a supplier sells an item: at least this many, in steps of this many. */
export interface QuantityRule {
  minQuantity: number;
  orderMultiple: number;
}

/**
 * The quantity to order for at least `wanted` units: the same when the supplier sells that many,
 * else the next one it does sell (600 ft of wire on 250 ft spools is 750).
 */
export function sellableQuantity(wanted: number, rule: QuantityRule): number {
  const least = Math.max(wanted, rule.minQuantity);

  return Math.ceil(least / rule.orderMultiple) * rule.orderMultiple;
}
