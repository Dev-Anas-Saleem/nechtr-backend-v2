# 0011: Stripe Billing for subscriptions, Connect direct charges for client payments

**Status:** Accepted, 2026-12-21

## Context

Roadmap phase 6 needs two money flows that look alike but are not: contractors paying Nechtr
every month, and homeowners paying contractors for a job. It also needs plan limits on the paid
AI work (renders, videos) and a way for Nechtr staff to step in. Stripe was already the planned
provider. The decisions were how the two flows use Stripe, how Stripe's state reaches our
database, and where the limits are enforced.

## Decision

- **Subscriptions use Stripe Billing with Checkout and the customer portal.** We never handle
  card details or build plan-change screens. Our table mirrors Stripe's subscription; Stripe is
  the source of truth for paid plans, and staff can only "comp" a company that has no live
  Stripe subscription.
- **Every company starts with a free trial, created lazily** on first billing access, so
  companies made before phase 6 need no backfill and a trial never depends on a card.
- **Client payments are direct charges on the contractor's own connected account.** The
  contractor is the merchant of record: their name is on the statement, they pay Stripe's fees,
  refunds and disputes are theirs, and Stripe does their verification. Nechtr can add an
  application fee (`PAYMENTS_PLATFORM_FEE_BPS`), off until the business decides. Destination
  charges were rejected because they make Nechtr the merchant of record and liable for disputes.
- **Webhooks are verified, stored once, and applied by a job.** One route takes both endpoints
  (platform and Connect) and tries both secrets. The event id is the primary key of
  `stripe_events`, which makes Stripe's retries harmless, and the row and its `stripe.event` job
  are written in one transaction, so a 200 always means the event will be applied. The handler
  never calls Stripe back: each row remembers the `created` time of the last event applied
  (`stripe_synced_at`) and skips older ones, since Stripe does not promise order.
- **Limits are counted in the request's transaction.** A per-month counter row is incremented
  next to the insert it guards; going over the limit rolls both back. No separate metering
  service, no race on the last slot, and a failed request costs nothing.
- **Staff actions are audited under the staff member, and suspension is checked in the auth
  guard**, so it applies to every company route at once.

## Consequences

- Plan prices and limits live in our `plans` table and in Stripe; staff keep the price id on the
  plan in step.
- A contractor must finish Stripe onboarding before homeowners can pay online; offline payments
  (cash, check) work without it.
- Missed webhooks are not re-fetched. Stripe retries for three days; after that, staff can replay
  an event from the Stripe dashboard.
- Seats are enforced on team invites (added later, see [0017](0017-team-invites.md)).
- The Stripe calls are written from Stripe's documentation for API version 2026-12-16 and tested
  against a fake; they still need one run in Stripe test mode with real keys.
