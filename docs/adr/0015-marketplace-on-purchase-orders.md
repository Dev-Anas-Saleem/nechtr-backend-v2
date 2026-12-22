# 0015: Marketplace as a read model over the catalog, with checkout into purchase orders

**Status:** Accepted, 2026-12-22

## Context

Roadmap phase 9b lets contractors browse and order from several brands and suppliers in one place.
The catalog, supplier price lists, company discounts and purchase orders exist already (phases 3
and 7), but ordering starts from a project's BOM and there is no way to compare suppliers or buy
for the shop.

## Decision

- **No separate product or listing tables.** An item is a catalog fixture or accessory, an offer is
  a `supplier_items` row, now with stock, lead time and pack rules. One price list serves BOM
  pricing, orders and the marketplace, so they can't disagree.
- **Search is one SQL read across the catalog and suppliers tables**, in the marketplace module.
  Going through each module's service would page and sort in memory. It only reads; writes stay
  with the owning modules.
- **Checkout drafts ordinary purchase orders**, one per supplier, through the orders module. The
  review, deposit rule, email, PDF, receiving and audit are the existing ones. Nechtr is not the
  seller: contractors order on their own supplier accounts and no money moves here.
- **`purchase_orders.project_id` is optional.** An order without a project is shop stock: there is
  no client, so no deposit to wait for and no stage to move.
- **One cart per member, guarded by a version**, with quantities set rather than added. A
  client-made checkout id is stored on the orders, so a retry returns them instead of ordering
  twice.
- **Prices are not reserved.** The cart shows today's price and what it was; drafts freeze it.

## Consequences

- Clients must accept a null `projectId` on orders.
- Prices and stock are as fresh as staff keep them until suppliers have an API.
- Text search uses `ILIKE` over the active catalog. Fine for some thousands of items; add trigram
  indexes when it grows past that.
- Earning on orders (a commission, or Nechtr as the seller) would need supplier agreements and a
  payment step, and can be added at checkout.
