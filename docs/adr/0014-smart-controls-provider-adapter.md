# 0014: Smart controls through provider adapters, commands as jobs, programs pushed whole

**Status:** Accepted, 2026-12-21

## Context

Roadmap phase 9a links a client's smart lighting controller after the install, so the contractor
can see it is working, switch zones and set schedules remotely. The controller brand is not chosen
yet (Pollinator's own hardware, or brands contractors already install), devices answer slowly or
not at all, and two companies must never control the same house.

## Decision

- **One `ControllerProvider` interface per maker's cloud**, with a fake one for development and
  tests. The rest of the module never knows the brand: it stores `provider` and the device's
  `external_id`, and every call goes through the adapter. A brand is one class and its
  credentials.
- **Claim with serial number and pairing code**, the way most smart hubs pair, through a partner
  account Nechtr holds. The claim is the only provider call made during a request, and it runs
  before the transaction so no lock waits on it.
- **One company per device**: a partial unique index on `(provider, external_id)` for linked rows.
  Indexes are not filtered by RLS, so it holds across companies.
- **Commands are rows plus jobs** (`controller.command`, own `control` queue), like renders: the
  API answers 202 at once, the worker talks to the device, retries a few times, and records the
  result. The command table is the property's remote-control history.
- **Schedules are saved here and pushed whole.** Every change pushes the full program (schedules,
  time zone, location) so the device runs on its own when the internet is down, and a push can
  never leave the device half-updated. Sunset and sunrise are triggers the device works out; the
  API works them out too (NOAA formulas) only to preview.
- **Status by scan**, like care reminders (ADR 0013): every 15 minutes the worker queues a check
  for each controller; going offline and coming back are domain events the office hears about.
- **The controller joins the asset register** (ADR 0013) when it is linked, so the property's
  record lists it with its warranty and service history.

## Consequences

- Nothing reaches real hardware until a brand's adapter is written and its partner account set
  up; the fake provider makes the whole flow testable meanwhile.
- Brands that need each contractor or homeowner to sign in (OAuth) need a per-company connection
  table with stored tokens, not in this step.
- The status scan costs one provider call per controller every interval; at thousands of
  controllers, brands with push webhooks should report status instead.
