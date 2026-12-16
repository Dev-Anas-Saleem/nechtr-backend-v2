# 0003: Row-level security with an app role and a system role

**Status:** Accepted, 2026-12-16

## Context

No company may read another's data, "enforced in the API and the database". Some work is
cross-company by nature: the outbox relay, the sweeper, identity lookup before the company is
known, and admin controls.

## Decision

- `nechtr_app` (API requests): every tenant table has RLS on `company_id = app.company_id`,
  set per transaction with `set_config(..., true)`.
- `nechtr_system` (`BYPASSRLS`): used explicitly through `DatabaseService.system()`.
- Neither role may UPDATE or DELETE `audit_events`.
- The migration owner owns the tables and is used only to migrate.

## Consequences

- A forgotten `WHERE company_id` returns nothing instead of leaking. Tests prove it.
- Two connection strings to manage. Code review must question every `system()` call.
- Admin reads through the system role must write audit events (to do in phase 4).
