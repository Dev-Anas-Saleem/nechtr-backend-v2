# Billing, payments and admin controls

Roadmap phase 6, "get paid". Three parts:

1. **Subscriptions**: what a contractor company pays Nechtr, through Stripe Billing.
2. **Invoices and client payments**: what a homeowner pays the contractor, through Stripe Connect.
3. **Admin controls**: what Nechtr staff can see and change across companies.

Modules: `stripe` (the gateway to Stripe), `billing` (plans, subscriptions, limits), `payments`
(payment accounts, invoices, payments, the public pay page), `webhooks` (receiving Stripe events)
and `admin`. The decisions behind the design are in
[ADR 0011](../adr/0011-stripe-billing-and-connect.md).

## Subscriptions

### Plans

`plans` is a platform table (no `company_id`, readable by everyone, written only by staff).
Each plan has a code, a monthly price, a Stripe price id and limits:

| Plan       | Price / month | Seats     | Renders / month | Videos / month |
| ---------- | ------------- | --------- | --------------- | -------------- |
| `starter`  | $99           | 3         | 100             | 10             |
| `pro`      | $249          | 10        | 500             | 50             |
| `business` | $499          | unlimited | unlimited       | unlimited      |

These are placeholders seeded by migration 0051 until Nechtr sets real pricing. Staff change them
with `POST /v1/admin/plans` and `PATCH /v1/admin/plans/{id}`, including the Stripe price id that
makes a plan purchasable. A plan without a Stripe price can still be given by staff (`comped`).

### A company's subscription

`company_subscriptions` has one row per company. A company gets it the first time anything reads
its billing: a free trial of `BILLING_TRIAL_PLAN` (default `pro`) for `BILLING_TRIAL_DAYS`
(default 14) days. Companies made before phase 6 get the same trial on first use.

| Status               | Can use paid features              | Set by                                      |
| -------------------- | ---------------------------------- | ------------------------------------------- |
| `trialing`           | yes, until `trial_ends_at`         | first access, or Stripe during a paid trial |
| `active`             | yes                                | Stripe                                      |
| `past_due`           | yes (Stripe is retrying the card)  | Stripe                                      |
| `comped`             | yes, until `comped_until` (if set) | Nechtr staff                                |
| `canceled`, `unpaid` | no                                 | Stripe                                      |
| `incomplete`         | no                                 | Stripe (first payment not finished)         |

Routes (`company.read` to read, `company.billing.manage` to change; owners and admins):

- `GET /v1/billing/plans`: active plans.
- `GET /v1/billing/subscription`: plan, status, dates, this month's usage and seats.
- `POST /v1/billing/subscription/checkout` `{ planCode }`: a Stripe Checkout page in subscription
  mode. A trial with more than 48 hours left carries over, so paying early does not lose days.
  Refused with `already_subscribed` when a Stripe subscription is live (use the portal) and
  `plan_not_purchasable` for a plan without a Stripe price.
- `POST /v1/billing/subscription/portal`: the Stripe customer portal to change plan or card,
  see invoices, or cancel.

The Stripe customer is created once per company (idempotency key `nechtr-customer-{companyId}`)
with `companyId` in its metadata. The subscription state only changes when Stripe tells us, by
webhook (below); the checkout's success redirect is a page for the user, not proof of payment.

### Monthly limits

`usage_counters` counts renders and videos per company per calendar month (UTC, `YYYY-MM`).
`EntitlementsService.consumeInTx(tx, metric)` runs inside the request's transaction, just before
a render or video row is inserted:

- the subscription must allow paid features, or the request fails with 402
  `subscription_inactive`;
- the counter is incremented with an upsert; if it is now over the plan's limit, the request fails
  with 402 `plan_limit_reached` and the transaction (counter included) rolls back.

Because the counter and the render are in one transaction, a failed request never uses up the
allowance, and concurrent requests cannot both take the last slot. Idempotent retries of the same
render are answered before the check and are not counted twice. Seats are checked when
inviting and when joining (`requireSeatInTx`): active members and open invites each take one. See
[team](team.md#seats).

## Invoices and client payments

### The contractor's Stripe account

Homeowners pay the contractor, not Nechtr. Each company connects its own Stripe account through
Connect (`payment_accounts`, one per company):

- `GET /v1/payments/account`: whether one exists and whether it can take charges and payouts.
- `POST /v1/payments/account/onboarding`: creates the connected account once (idempotency key
  `nechtr-account-{companyId}`) and returns a Stripe onboarding link. The user comes back to
  `WEB_APP_URL/settings/payments`.

The account is created with the contractor paying Stripe's fees, Stripe collecting the
requirements and owning losses, and full access to the Stripe dashboard. `account.updated`
webhooks keep `charges_enabled`, `payouts_enabled` and the list of requirements due in step.

### Invoices

`invoices` belong to a project and its client. Kinds: `deposit`, `progress`, `final`, `other`.
Lines are stored as JSON (`description`, `quantity`, `unitPriceCents`, optional `taxable`), and
totals are computed by `invoice-math.ts` in whole cents.

- `POST /v1/projects/{id}/invoices/from-proposal` `{ proposalId, kind, amountCents? }`: only from
  a signed proposal, using its chosen option. `deposit` bills the deposit the proposal asked for;
  `final` bills what is left of the option's total after earlier invoices; `progress` needs an
  amount. Guards: `already_fully_invoiced`, `deposit_already_invoiced`, `amount_too_high`.
- `POST /v1/projects/{id}/invoices`: a free-form invoice (progress or other).
- `PATCH` and `DELETE` work only on drafts (with `version` for optimistic locking).
- `POST /v1/invoices/{id}/issue`: gives the next number for the company (from 1001, under an
  advisory lock so two issues cannot share one), makes the PDF, and publishes `invoice.issued`.
- `POST /v1/invoices/{id}/send` `{ channels }`: issues it if needed and sends the homeowner a
  secure link by email or SMS (a client link with purpose `invoice`, valid at least 90 days).
- `POST /v1/invoices/{id}/void` `{ reason }`: only without payments; revokes its links.
- `GET /v1/invoices` filters by status: `draft`, `open`, `partially_paid`, `overdue`, `paid`,
  `void`. `overdue` and `partially_paid` are worked out from `due_on` and `amount_paid`; the stored
  status stays `open` until the balance is zero.

Permissions: `invoice.read` (viewers and up), `invoice.edit` and `invoice.send` (sales and up),
`payment.record` (admins and owners) for voiding and recording payments.

### Payments

`payments` records every payment against an invoice:

- **Online** (`card`, `us_bank_account`): the homeowner opens the link,
  `GET /v1/public/links/{token}/invoice` shows the invoice, and
  `POST /v1/public/links/{token}/invoice/checkout` creates a Stripe Checkout page for the balance
  on the contractor's account (a direct charge). The payment is recorded as `pending` until the
  `checkout.session.completed` webhook (card) or `checkout.session.async_payment_succeeded`
  (bank debit, days later) marks it `succeeded`. `charge.refunded` updates `refunded_cents` and
  marks a full refund `refunded`.
- **Offline** (`cash`, `check`, `other`): `POST /v1/invoices/{id}/payments`, refused above the
  balance (`payment_exceeds_balance`) or dated in the future.

Each successful payment recomputes `amount_paid`. A zero balance marks the invoice `paid` and
publishes `invoice.paid`; every payment publishes `payment.received`, which notifies whoever
issued the invoice when the client paid online.

### Nechtr's fee

`PAYMENTS_PLATFORM_FEE_BPS` (basis points, default 0) adds an application fee to each online
payment, kept on the payment row as `platform_fee_cents`. Whether Nechtr takes a fee is an open
business question, so it is off by default.

## Stripe webhooks

One route, `POST /v1/webhooks/stripe`, takes events from two Stripe webhook endpoints:

| Endpoint in Stripe                 | Secret                          | Events                                                                                                                                                  |
| ---------------------------------- | ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Your account                       | `STRIPE_WEBHOOK_SECRET`         | `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`                                                       |
| Connected accounts ("Connect" box) | `STRIPE_CONNECT_WEBHOOK_SECRET` | `account.updated`, `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `charge.refunded` |

The signature is checked against both secrets with the raw body (the API keeps it with
`rawBody: true`). A bad signature is 400. A verified event:

1. finds its company (the connected account, else `metadata.companyId`, else the Stripe customer);
2. is stored once in `stripe_events` (the event id is the primary key, so Stripe's retries are
   ignored), and a `stripe.event` job is enqueued in the same transaction;
3. returns 200 at once. The worker applies it with retries (8 attempts, up to a day).

Stripe does not promise order. Each synced row keeps `stripe_synced_at`, the `created` time of the
last event applied, and older events are skipped. Events for unknown companies are stored with no
company and ignored. Events we do not handle answer `{ handled: false }`.

## Admin controls

`/v1/admin/*` is for Nechtr staff: users with platform role `super_admin` or `support`. It reads
across companies with the system database role and audits what it changes (and viewing a
company's details) under the staff member's name.

| Route                                       | Who                          | What                                                                                                          |
| ------------------------------------------- | ---------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `GET /v1/admin/companies`                   | staff                        | search by name, filter by subscription status, suspended                                                      |
| `GET /v1/admin/companies/{id}`              | staff                        | members, subscription, usage, payment account                                                                 |
| `POST /v1/admin/companies/{id}/suspend`     | staff                        | `{ reason }`: members get 403 `company_suspended`                                                             |
| `POST /v1/admin/companies/{id}/reactivate`  | staff                        | lifts the suspension                                                                                          |
| `PUT /v1/admin/companies/{id}/subscription` | super admin                  | comp a plan, extend a trial, or cancel (not over Stripe)                                                      |
| `GET/POST/PATCH /v1/admin/plans`            | GET staff, write super admin | prices, limits, Stripe price ids                                                                              |
| `GET /v1/admin/users?email=`                | staff                        | find users by email prefix                                                                                    |
| `PUT /v1/admin/users/{id}/platform-role`    | super admin                  | grant or remove staff roles (not your own)                                                                    |
| `GET /v1/admin/metrics`                     | staff                        | companies (new, suspended), subscriptions by status, monthly recurring revenue, renders and videos this month |
| `GET /v1/admin/audit`                       | staff                        | the audit log across companies, newest first                                                                  |

`PUT .../subscription` is refused with `has_stripe_subscription` while a live Stripe subscription
exists, so staff cannot silently override what a customer pays for; cancel it in Stripe first.

## Setting it up for real

1. In Stripe, turn on Connect, create one product with a monthly price per plan, and put the price
   ids on the plans with `PATCH /v1/admin/plans/{id}`.
2. Set `STRIPE_PROVIDER=stripe` and `STRIPE_SECRET_KEY`.
3. Add the two webhook endpoints above, both to `https://<api>/v1/webhooks/stripe`, and set their
   signing secrets.
4. Configure the customer portal in the Stripe dashboard (plans customers may switch to).
5. Set `WEB_APP_URL` to the web app; Stripe sends users back to `/settings/billing` and
   `/settings/payments` there.

Locally, `STRIPE_PROVIDER=fake` returns fake ids and links, and `npm run smoke` sends signed
webhooks itself. To try real test mode, use `stripe listen --forward-to
localhost:3000/v1/webhooks/stripe` and `--forward-connect-to` with the same address.
