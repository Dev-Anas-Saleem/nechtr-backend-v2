# Marketplace: every brand and supplier in one place

Roadmap phase 9b. Contractors search everything for sale across brands, see what each supplier
charges **them**, fill one cart from any mix of suppliers, and check out into one purchase order
per supplier. It is built on what was there: the catalog (brands, fixtures, accessories),
suppliers with their price lists, and supplier orders. The `marketplace` module owns two tables:

| Table                    | What it holds                                                          |
| ------------------------ | ---------------------------------------------------------------------- |
| `marketplace_carts`      | one cart per member per company, with a version                        |
| `marketplace_cart_lines` | an offer (`supplier_items` row), a quantity, and the price when put in |

```
search ──▶ compare offers ──▶ cart (mixed suppliers) ──▶ checkout ──▶ draft order per supplier
 brands,    net price, stock,   today's prices,            project or    review, send, receive
 types      lead time           minimums, problems         shop stock    (orders module)
```

## Items and offers

An **item** is a catalog fixture or accessory. An **offer** is one supplier's price for it: part
number, list price, stock, lead time, and how it is sold (`minQuantity`, `orderMultiple`: 250 for
a 250 ft spool). An item is in the marketplace when at least one active supplier has an active
price for it.

`GET /v1/marketplace/items` searches with `q` (name, model, brand, supplier part number,
nickname), `itemType`, `fixtureType`, `accessoryKind`, `brandId`, `supplierId`, `mySuppliers` and
`inStock`, sorted by `name` or `price`. Filters on supplier or stock also filter the offers shown;
`GET /v1/marketplace/items/{id}` shows them all.

- Net prices take off the company's own discount with that supplier (`company_suppliers`), the
  same way BOM pricing and orders do (`netPriceCents`). Suppliers the company has not linked show
  list prices with `linked: false`; it can still order from them.
- Offers come best first: the company's currency, then the lowest net price, then suppliers it
  buys from. Prices in different currencies are never compared, so `sort=price` only looks at
  offers in the company's currency.

`GET /v1/marketplace/brands` and `/suppliers` are the browse pages, with item counts.

## Cart

Each member has their own cart per company. `PUT /v1/marketplace/cart/items/{offerId}` with a
`quantity` sets how many (not how many more), so a retry is safe. A quantity the supplier does not
sell gets 422 `quantity_not_sold` with a `suggestedQuantity`; it is never changed silently.

The cart is always read at today's prices, grouped by supplier, and points out:

- `previousUnitPriceCents`: the price changed since the item was put in;
- `belowMinimumCents`: how much is missing to the supplier's minimum order (a warning only);
- `problem`: `unavailable` (retired since) or `quantity` (sold differently since), which must be
  fixed before checkout.

## Checkout

`POST /v1/marketplace/cart/checkout` with the cart's `version` makes one **draft** purchase order
per supplier and takes those lines out of the cart. Nothing reaches a supplier yet: drafts are
reviewed and sent with `POST /v1/orders/{id}/send`, by an admin or owner, as always.

- `projectId` puts the orders on a project: the deposit rule and stages apply as usual. Without
  it they are **shop stock**: no project, no deposit to wait for, shipped to the company's address.
- `supplierIds` checks out part of the cart.
- `id` (client-made) makes a retry return the orders the first try made.
- 409 `version_conflict` when the cart changed on another device, `cart_needs_attention` with the
  lines to fix, `cart_empty`.

## Permissions

| Permission    | Who                     | Allows                        |
| ------------- | ----------------------- | ----------------------------- |
| `order.read`  | viewer and up           | search, brands, suppliers     |
| `order.edit`  | sales, designer, and up | their own cart and checkout   |
| `order.place` | admin, owner            | sending the orders it drafted |

Installers see no prices, so no marketplace.

## Keeping it stocked

Nechtr staff (`catalog_editor`) keep brands, items, suppliers and prices in the admin routes:
`PUT /v1/admin/suppliers/{id}/items` also takes `stockStatus`, `leadTimeDays`, `minQuantity` and
`orderMultiple`; fields left out keep their value. Suppliers have a `description` and
`minOrderCents`. Stock is what staff last entered, `unknown` until then, not a live feed.

`npm run db:seed` adds a second demo brand and supplier to compare with.

## Not yet

- Real brands, suppliers and price lists, and a file import for them (prices go in through the API).
- Live stock and prices, and placing orders, through supplier APIs. Orders go by email.
- Paying suppliers through Nechtr. Contractors pay on their own supplier accounts.
- Suppliers signing in to manage their own listings.
