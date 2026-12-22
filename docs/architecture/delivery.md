# Delivery: supplier orders, install jobs and the handover

Roadmap phase 7: after the client signs, order the parts, install them, and hand the lighting
over. Three modules, each owning its tables:

| Module      | Owns                                                                             |
| ----------- | -------------------------------------------------------------------------------- |
| `orders`    | `purchase_orders`, `purchase_order_lines`: orders to suppliers                   |
| `installs`  | `install_jobs`, crew, checklist items and templates, photos, materials, as-built |
| `handovers` | `handovers`, `fixture_aiming`, `punch_items`, `handover_signoffs`                |

The project moves along on its own: sending the first order moves it to `ordered`, completing
the install to `installed`, the client's sign-off to `handed_over`. A stage never moves back.

```
signed proposal ──▶ orders (one per supplier) ──▶ install job ──▶ walkthrough ──▶ sign-off
  deposit paid         sent, confirmed, received     crew, days,     aiming,          pack PDF,
                                                     checklist,      punch list       final invoice
                                                     photos, as-built
```

## Supplier orders

`POST /v1/projects/{id}/orders/from-bom` drafts the orders from the BOM of the signed proposal's
chosen option (422 `bom_required` if that option has none). Lines are split across the
company's suppliers with the same quotes the BOM uses (phase 3): each line goes to the best
supplier that prices it; a catalog line nobody prices goes to the best supplier as "please
quote"; custom lines (trenching, labor) are not ordered and come back as `skipped`. Drafting
twice is refused (409 `bom_already_ordered`) until the drafts are cancelled or deleted. Orders
can also be made by hand, or from a [marketplace](marketplace.md) cart. An order without a
project is shop stock: it skips the deposit check and moves no stage (`GET /v1/orders?stock=true`).

Prices on an order are net of the company's discount with that supplier, and the company's
account number goes on it. Numbers count from 1001 per company.

| Status      | How                                                                        |
| ----------- | -------------------------------------------------------------------------- |
| `draft`     | from the BOM or by hand; lines can be edited                               |
| `sent`      | `POST .../send`: emailed to the supplier, or `method: none` if phoned in   |
| `confirmed` | `POST .../confirm` with the supplier's reference and expected date         |
| `delivered` | `POST .../receive` until every line has arrived (`all: true` or per line)  |
| `cancelled` | `POST .../cancel`; the supplier is emailed if the order had been sent them |

Sending needs the signed proposal's deposit paid when the company setting
`ordersRequireDeposit` is on (the default): 409 `deposit_not_paid`. Sending makes a
`purchase_order` PDF and publishes `order.placed`; full delivery publishes `order.delivered`,
which tells whoever sent the order.

## Install jobs

One live install job per project (`install_jobs_live_key`); a cancelled one can be replaced.
The office (`install.manage`) makes it with a crew (one lead) and books install days, which are
appointments of type `install` on the team calendar (the usual conflict check, the client is
told). The checklist is copied from the company's default template, or the built-in one, so
editing a template never changes jobs under way.

The crew (`install.work`) works it on site from phones:

- ticks checklist steps, with a note;
- uploads photos (`before`, `during`, `after`, `night`) as media of kind `install_photo`, the same
  presigned PUT as site photos; a photo can be tied to a checklist step;
- logs materials used;
- records as-built changes (`added`, `moved`, `removed`, `replaced`), which are written into the
  lighting plan straight away, so the as-built plan is the plan.

Every create takes a client-made id, and repeating it changes nothing, so the app can queue work
offline and replay it. The first thing recorded starts a planned job. Completing needs every
required step ticked (409 `checklist_incomplete` with the open ids), publishes
`install.completed` and moves the project to `installed`. Photos can still be added afterwards
(night shots from the walkthrough).

Installers only see and work jobs they are crew on (403 `not_on_crew`); `GET
/v1/install-jobs?mine=true` lists theirs with the next install day.

## Night walkthrough and handover

`POST /v1/projects/{id}/handover` starts it once the project has an install job. Then:

- `POST /v1/handovers/{id}/walkthrough` books the night walkthrough (appointment type
  `walkthrough`, the crew by default).
- `PUT /v1/handovers/{id}/aiming/{planFixtureId}` logs how each plan fixture was set: direction,
  beam, brightness, lamp, colour temperature, notes. Fields left out keep their value. The
  direction is written to the plan fixture (as an as-built change), so the plan shows it.
- Punch items: small fixes found that night, ticked as they are done (also after sign-off).
- `PATCH /v1/handovers/{id}` sets the timer and zone settings the client should know.

### Sign-off

The client signs on the crew's device: `POST /v1/handovers/{id}/sign` with their name, an
optional drawn signature and `agree: true`. It needs the install completed (409
`install_not_completed`) and no open punch items, unless the client accepts them as follow-ups
(`acceptOpenItems`; 409 `punch_items_open` otherwise). Like proposals (ADR 0006) it stores the
consent words, the signature, who held the device, the IP and user agent, and a SHA-256 of what
was signed off (settings, fixtures with aiming, punch list). The app role can insert a sign-off
but never change or delete one.

Signing makes the `handover_pack` PDF, marks the handover completed, moves the project to
`handed_over` and publishes `handover.completed`. Subscribers:

- `FinalInvoiceDrafter` (payments) drafts the `final` invoice for what is left of the signed
  proposal, once. The office reviews and sends it.
- `HandoverPackDelivery` waits for `document.ready` of the pack, then sends the client a link
  to it (the email given at sign-off, else the client's email or phone), once.

### The handover pack

Fixtures with their aiming (numbered as on the plan), timer and zone settings, the company's
warranty terms, the care guide (company setting `careGuide`, else a built-in one), follow-ups
still open, after and night photos (up to 8), the sign-off, then the as-built lighting plan
pages. Each light and transformer gets warranty clocks in the installed asset register when the client
signs off (see [Client care](care.md)).

## Permissions

| Permission       | Roles                                     |
| ---------------- | ----------------------------------------- |
| `order.read`     | viewer, sales, designer, admin, owner     |
| `order.edit`     | sales, designer, admin, owner             |
| `order.place`    | admin, owner (send and cancel)            |
| `install.read`   | installer, viewer and up                  |
| `install.work`   | installer, sales, designer, admin, owner  |
| `install.manage` | designer, admin, owner                    |
| templates        | `company.settings.edit` (admin and owner) |

## Events

`order.placed`, `order.delivered`, `install.completed`, `handover.completed`.

## Not yet

- Sending orders through supplier APIs or EDI (email and phone today).
- Remote sign-off through a client link (the client signs on site today).
- Matthew's install checklist and care guide, to replace the placeholder wording.
