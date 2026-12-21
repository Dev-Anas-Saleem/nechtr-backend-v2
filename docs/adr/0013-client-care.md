# 0013: Client care: a property asset register, frozen agreements, scanned reminders

**Status:** Accepted, 2026-12-21

## Context

Roadmap phase 8 keeps the client after the handover: know what is installed at each house and
what is still under warranty, sell maintenance plans, run the visits, and remind the office when
something is due. The decisions were where the register comes from and what it belongs to, how
plan changes affect clients who already bought, and how reminders are made without sending
twice.

## Decision

- **The register is built from the as-built plan and the survey at sign-off**, not typed in.
  The install already wrote every change into the plan (ADR 0012), so the plan is the truth. Each
  asset keeps the id of the plan point or survey transformer it came from, so building is
  idempotent and can be re-run.
- **Assets belong to the property**, with the project as a note. A house outlives a project: a
  later extension or a repair adds to the same register. Assets are never deleted; a replaced
  asset points at its replacement, so the history of each light is kept.
- **Warranty clocks are stored dates**, worked out once from the install date: product from the
  catalog item's new `warrantyMonths`, labor from the company's `laborWarrantyMonths`. Lists and
  reminders filter on plain dates, and a claim records whether the asset was covered on the day.
- **An agreement freezes its plan** (name, visits, price, term, checklist), like a sent proposal
  freezes its prices (ADR 0006). Editing a plan only affects new sales. One active agreement per
  property.
- **Reminders come from a scan with a ledger**, like appointment reminders (ADR 0009): the worker
  looks a company-set number of days ahead, in the company's time zone, and inserts each
  reminder into `care_reminders` (unique per kind, target and date) before queueing a
  `care.remind` job with the same idempotency key. The handler re-checks the target, so a moved
  date or a cancelled agreement ends it quietly. Opening the due visit, renewing and expiring
  terms are done by the same jobs, so there is one place where time moves care forward.
- **Visits reuse what exists**: appointments of type `service` for booking, the documents worker
  for the service report, client links for sending it, payments for the agreement's invoice.

## Consequences

- The register only knows what the plan and survey knew; assets installed before Nechtr are added
  by hand.
- Renewal invoices are drafted, not sent; the office issues them until online renewals exist.
- Reminders reach the office only; client-facing reminders are a later step.
