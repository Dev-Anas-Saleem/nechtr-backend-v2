# 0008: The lighting plan stores geometry; the survey stays the electrical input

**Status:** Accepted, 2026-12-20

## Context

The site survey (ADR 0007) checks voltage drop from typed-in lengths: the cable between fixtures
on each run and each branch. Contractors measure those with a wheel or guess them. A top-down plan
can give real lengths, but it is drawn over images of any size and scale, edited offline on a
phone, and often half-finished while the survey already has numbers in it.

## Decision

- **Store points in plan units with one scale per plan.** The base image's pixels (or feet on a
  blank grid) are the units; `feet_per_unit` converts. Calibrating the scale after drawing, which
  contractors do, then changes no stored point.
- **Measure on read, store no lengths.** Like the electrical check, lengths are computed every
  time from the points (microseconds), so they are never stale. The geometry is pure functions.
- **One model for daisy chains and hubs.** A run is a trunk from its transformer; each fixture
  joins it at the nearest point by a straight leg. The order along the trunk gives the survey's
  `distance_ft` and `leg_ft`, so the voltage engine needs no change.
- **Link, don't copy, the survey's wiring.** Plan runs and transformer markers reference survey
  wire runs and transformers. Gauge, tap and labels live in one place.
- **Sync to the survey explicitly.** The survey remains what the check and the BOM read. A sync
  step writes the plan's fixtures and lengths into the survey runs, audited, and skips runs the
  plan cannot measure yet. The plan shows `inSync` and an issue until then. Automatic sync was
  rejected: a half-drawn plan would silently replace measured numbers.
- **One physical fixture, many photos.** A plan fixture links to placements on scene photos
  through a link table with one row per placement, so a placement belongs to one plan fixture.
- **Company-scoped unique keys.** Uniqueness on links (a transformer placed once, a run drawn
  once) includes `company_id`, so a key clash can never reveal another company's rows and the
  composite foreign keys refuse cross-company links first.

## Consequences

- The survey keeps working without a plan, and a plan can be drawn before the survey is wired.
- Clients must call sync after drawing; the plan's issues tell them when.
- A satellite base layer is an image the app uploads. Fetching aerial imagery server-side (and
  its licence terms) is left to the app for now.
