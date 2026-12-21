# 0012: Delivery: orders split from the signed BOM, offline-safe install jobs, on-site sign-off

**Status:** Accepted, 2026-12-21

## Context

Roadmap phase 7 covers the work between a signed proposal and a finished job: ordering parts
from several suppliers, running the install with a crew on phones in yards with poor signal,
and handing the lighting over at a night walkthrough. The decisions were where orders come
from, how crews record work offline, how changes on site reach the plan, and how the client
signs off.

## Decision

- **Orders are drafted from the signed option's BOM and split by supplier with the BOM's own
  quotes.** One rule decides who supplies what, in one place (`planOrders`): each line goes to
  the best supplier that prices it. Orders keep their own lines and prices, so later BOM edits
  never change an order already sent. Sending is held until the deposit is paid
  (`ordersRequireDeposit`, on by default), so a contractor never buys parts for a job that has
  not paid.
- **Every crew write takes a client-made id and is a no-op when repeated.** The app queues
  checklist ticks, photos, materials and as-built changes offline and replays them; no
  separate sync protocol. Photos use the existing presigned upload, as media of kind
  `install_photo`.
- **As-built changes are applied to the lighting plan when recorded**, not kept as a diff
  applied later. The plan is always the as-built plan, the handover pack can print it as is, and
  each change is audited on the plan with the install job as its source. The aiming direction
  from the walkthrough is written the same way.
- **The client signs off on the crew's device**, with the same evidence as proposal signing
  (ADR 0006): consent words, drawn or typed signature, who held the device, IP, user agent, and
  a SHA-256 of the summary they saw. Sign-offs are insert-only for the app role. A remote link
  was not needed: the walkthrough is in person.
- **Follow-on work hangs off events.** `handover.completed` drafts the final invoice in the
  payments module and the pack is sent on `document.ready`, so handovers never write invoices
  and a slow PDF never holds up the sign-off.

## Consequences

- Orders go by email or are marked as phoned in; supplier APIs can be added as another send
  method later.
- An as-built change cannot be undone by deleting it; the crew records the opposite change.
- The pack's warranty section is the company's terms; per-fixture warranty clocks wait for the
  installed asset register (phase 8).
- The checklist and care guide wording are placeholders until the company's install standard
  replaces them (both are editable per company).
