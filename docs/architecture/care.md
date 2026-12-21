# Client care: installed assets, warranties, service plans and visits

Roadmap phase 8: keep the client after the handover. One module, `care`, owns these tables:

| Table                 | What it holds                                                                    |
| --------------------- | -------------------------------------------------------------------------------- |
| `installed_assets`    | every fixture, transformer and controller at a property, with warranty clocks    |
| `warranty_claims`     | a claim against an asset's product or labor warranty, and how it was resolved    |
| `service_plans`       | the company's plans ("Care Plus": 2 visits a year, $299), with a visit checklist |
| `service_agreements`  | a plan sold for one property, with its terms frozen at the sale                  |
| `service_visits`      | maintenance, repair and warranty visits, with a checklist and a service report   |
| `service_visit_items` | what was done to which asset on a visit                                          |
| `care_reminders`      | the ledger of reminders already queued, so each one is sent once                 |

```
sign-off ──▶ asset register ──▶ service agreement ──▶ visit due ──▶ visit booked ──▶ completed
handed_over   fixtures,           plan, term,          (reminder      appointment      report PDF
              transformers,       first invoice,        opens it)      on calendar      to client,
              warranty clocks     in_service                                            next visit due
```

## The asset register

The register is built from the handover when the client signs off (`handover.completed`, see
`AssetRegisterBuilder`): one asset per light in the as-built plan (with its aiming and timer
settings from the walkthrough) and one per transformer in the site survey. Each asset keeps a
`sourceId` (the plan point or the survey transformer), so building twice adds nothing:
`POST /v1/projects/{id}/assets/from-handover` runs it again by hand. Assets added later (a light
added on a visit, a controller) are made with `POST /v1/properties/{id}/assets`.

Assets belong to the property, not the project, so a second project at the same house adds to the
same register. An asset is `active`, `replaced` (it points at its replacement) or `removed`; it is
never deleted, so the history of a light stays readable.

### Warranty clocks

Each asset has two clocks, both starting on its install date:

- **product**: `warrantyMonths` of its catalog fixture or accessory (new catalog field), or none;
- **labor**: the company setting `laborWarrantyMonths` (default 12).

A clock ends on the day before the same date `n` months later (12 months from 15 March ends on
14 March). The API reports each as `none`, `active`, `ending_soon` (within the company setting
`careReminderDays`, default 21) or `expired`. A replacement asset starts new clocks.
`GET /v1/warranties/expiring?withinDays=` lists what ends soon across the company.

### Warranty claims

`POST /v1/assets/{id}/warranty-claims` opens a claim for `product` or `labor` cover; whether the
asset was still covered on the claim date is stored on the claim (`inWarranty`), not checked
again later. The office (`warranty.manage`) then submits it to the manufacturer with their
reference, records the decision (approved or denied) and resolves it: `repaired`, `credited`,
`none`, or `replaced`, which needs a replacement asset (given in the call, or one the asset was
already replaced by), else 422 `replacement_required`.

## Service plans and agreements

Plans are company settings (`company.settings.edit`): name, visits a year (1 to 12), price, term
in months and the visit checklist. A plan in use by an agreement can't be deleted (409
`plan_in_use`); deactivate it instead.

`POST /v1/projects/{id}/service-agreements` sells a plan for the project's property:

- the plan's name, visits, price, term and checklist are copied onto the agreement, so editing
  the plan never changes what a client bought;
- one active agreement per property (409 `agreement_exists` otherwise);
- the first term's invoice is drafted in payments (kind `other`), for the office to issue;
- the first visit is due one interval after the start (12 months / visits a year);
- the project moves to `in_service`, and `service_agreement.started` is published.

When a term ends, the reminder scan renews it (`autoRenew`, a new term and a new draft invoice,
`service_agreement.renewed`) or expires it (`service_agreement.ended`). Cancelling an agreement
cancels its open visits.

## Service visits

A visit is `maintenance` (from an agreement), `repair` or `warranty`, and `open`, `completed` or
`cancelled`. One open maintenance visit per agreement (409 `visit_already_open`). The checklist is copied from the
agreement (or the built-in one) when the visit opens.

- The office (`service.manage`) opens it (`POST .../service-agreements/{id}/visits`, or on a project
  for repairs) and books it: `POST .../schedule` makes an appointment of type `service_visit` with the
  usual conflict check and client notice; a booked visit can't be booked twice (409
  `visit_already_booked`).
- The technician (`service.work`) ticks the checklist, logs work against assets
  (`POST .../items`: checked, cleaned, adjusted, lamp_replaced, repaired, and so on) and completes it
  with a summary. Installers see only visits they are booked on (403 `not_booked` otherwise).
- Completing makes a `service_report` PDF (checklist, work by asset, warranty state, next visit),
  completes the appointment, moves the agreement's next visit on, and publishes
  `service_visit.completed`. The report is sent to the client as a link by email or SMS when it is
  ready, unless `sendReport` is off.

The next visit is due one interval after the later of the due date and the day it was done, so a
late visit doesn't leave the next one overdue.

## Reminders

The worker scans every `CARE_REMINDER_INTERVAL_MS` (default an hour) across all companies, in each
company's time zone, and looks `careReminderDays` ahead:

| Kind              | When                                           | What happens                                                   |
| ----------------- | ---------------------------------------------- | -------------------------------------------------------------- |
| `visit_due`       | an agreement's next visit is within the window | opens the maintenance visit, publishes `service_visit.due`     |
| `renewal_due`     | a term ends within the window                  | publishes `service_agreement.renewal_due`                      |
| `term_ended`      | a term ended yesterday or earlier              | renews or expires the agreement                                |
| `warranty_ending` | a warranty clock at a property ends soon       | publishes `warranty.ending`, only for properties not on a plan |

Each reminder is written to `care_reminders` (unique per kind, target and date) and queued as a
`care.remind` job with the same idempotency key, so a scan that runs twice queues nothing new. The
office is told in the app (`CareReminderNotifier`): the person who sold the agreement or project,
else the first owner. The `warranty_ending` reminder is the prompt to sell a plan.

## Permissions

| Permission        | Owner, admin | Designer | Sales | Installer | Viewer |
| ----------------- | ------------ | -------- | ----- | --------- | ------ |
| `asset.read`      | yes          | yes      | yes   | yes       | yes    |
| `asset.edit`      | yes          | yes      | yes   | yes       |        |
| `warranty.manage` | yes          | yes      |       |           |        |
| `agreement.read`  | yes          | yes      | yes   |           | yes    |
| `agreement.edit`  | yes          | yes      | yes   |           |        |
| `service.read`    | yes          | yes      | yes   | yes       | yes    |
| `service.work`    | yes          | yes      | yes   | yes       |        |
| `service.manage`  | yes          | yes      | yes   |           |        |

## Not yet

- Photos on service visits (the install photo upload can be reused).
- Client-facing renewal notices and paying a renewal online; the office issues the drafted invoice.
- The built-in service checklist is a placeholder until the company's service standard replaces it.
- Per-asset warranties in the handover pack; the pack still prints the company's terms.
