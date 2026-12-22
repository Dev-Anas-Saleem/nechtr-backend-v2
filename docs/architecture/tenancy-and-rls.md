# Tenancy and row-level security

Contractors are competitors, so isolation is enforced twice: in the API and in PostgreSQL itself.

## How the company is chosen

1. The client sends `X-Company-Id` (a user can belong to several companies).
2. `AuthGuard` checks that the caller has an **active** membership in that company and loads the
   role. The company is never taken from a request body.
3. `DatabaseService.tenant()` opens a transaction and runs
   `set_config('app.company_id', ..., true)` and `set_config('app.user_id', ..., true)`.
   Both settings end with the transaction, so a pooled connection never leaks them.

## Database roles

| Role            | Used by                                                                         | RLS                    |
| --------------- | ------------------------------------------------------------------------------- | ---------------------- |
| migration owner | `migrate` only                                                                  | owns the tables        |
| `nechtr_app`    | API requests (`DATABASE_URL`)                                                   | enforced               |
| `nechtr_system` | worker relay and sweeper, identity lookup, admin routes (`DATABASE_SYSTEM_URL`) | bypassed (`BYPASSRLS`) |

Use `DatabaseService.system()` only where cross-company access is the point. Admin reads will
also write audit events (TODO in `admin.controller.ts`).

## Policies (migration `0001_tenancy_rls_and_roles.sql`)

| Table                                   | `nechtr_app` can see / write                                                          |
| --------------------------------------- | ------------------------------------------------------------------------------------- |
| `companies`                             | the current company; read access to every company the user is an active member of     |
| `company_memberships`                   | rows of the current company, plus the user's own memberships                          |
| `company_invites`                       | the current company; the invited person's lookup goes through the system role         |
| `users`                                 | themself, plus members of the current company. Inserts go through the system role     |
| `jobs`                                  | the current company                                                                   |
| `outbox`                                | insert only, for the current company                                                  |
| `notifications`                         | the caller's own rows in the current company; the worker (no user) sees the company's |
| `device_tokens`                         | the caller's own devices; registering goes through the system role                    |
| `audit_events`                          | select and insert for the current company. **No UPDATE or DELETE for any app role**   |
| `content_reports`                       | the current company; staff read across companies with the system role                 |
| `account_deletions`, `company_closures` | nothing: platform data, system role only                                              |

`app_user_company_ids()` and `app_company_user_ids()` are `SECURITY DEFINER` helpers so policies
can consult memberships without recursing into the memberships policy.

## Rules for new tables

1. Add `company_id uuid not null` (unless the table is global, like the curated catalog).
2. In the migration: `ENABLE ROW LEVEL SECURITY`, a policy on `company_id = app_current_company_id()`,
   and explicit `GRANT`s to `nechtr_app` and `nechtr_system`. Grant only what is needed.
3. Add a case to `test/tenancy.e2e-spec.ts` proving another company's rows stay invisible.

4. Nothing to do for erasing a closed company: `erase_closed_company()` deletes from every table
   that has a `company_id` column. It is the only code that deletes tenant rows and audit history,
   and it refuses a company that is not closed or not yet due. See
   [account deletion](account-deletion.md). A tenant table must therefore have `company_id` itself.

## Global tables

The fixture catalog (`fixture_brands`, `fixtures`), accessories, suppliers and their price lists
(`supplier_items`) are shared by every company and have no RLS.
`nechtr_app` may only `SELECT` them; staff edits go through `/v1/admin` with the system role and are
written to the audit log with `company_id` null.

## Keeping child rows in their company

RLS filters what a company can read, but a foreign key check is not filtered. A child row that
points at a parent (a scene at its project) therefore uses a composite foreign key on
`(company_id, parent_id)` against a `UNIQUE (company_id, id)` on the parent. Even with a known id
from another company, the insert fails.

## Audit log partitions

`audit_events` is range-partitioned by month. The worker calls `ensure_audit_partitions(2)` at
start-up and daily, creating this month and the next two. A default partition catches anything
outside them.
