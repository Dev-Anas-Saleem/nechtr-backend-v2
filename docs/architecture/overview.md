# Architecture overview

## Processes

One image, two long-running processes and one one-shot command:

| Process | Entry                      | Does                                                                                                                      |
| ------- | -------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| API     | `dist/main.js`             | HTTP. Verifies the caller, checks permissions, reads and writes PostgreSQL, enqueues jobs. Never waits on an AI provider. |
| Worker  | `dist/worker.js`           | Publishes the outbox to BullMQ, runs job handlers, sweeps stuck jobs, creates audit partitions.                           |
| Migrate | `dist/database/migrate.js` | Applies SQL migrations. Runs once per deploy before new tasks start.                                                      |

Both processes are stateless and scale out independently: the API on CPU and request count, the
worker on queue depth.

## Modules

Modules follow business areas and talk to each other only through exported services, never each
other's tables. That keeps a later split into services possible.

| Module          | Status | Owns                                                          |
| --------------- | ------ | ------------------------------------------------------------- |
| identity        | built  | users, Firebase token verification, the global auth guard     |
| authz           | built  | company roles, platform roles, permissions, permissions guard |
| companies       | built  | companies (tenants), memberships, settings, branding          |
| team            | built  | invites, changing roles, removing members, leaving            |
| audit           | built  | append-only audit events (feature 7)                          |
| jobs            | built  | job table, outbox, queues, runner, sweeper, domain events     |
| admin           | built  | `/v1/admin`: companies, suspension, plans, staff roles        |
| customers       | built  | clients (homeowners) and their properties                     |
| projects        | built  | projects (one per job at a client property) and their scenes  |
| health          | built  | liveness and readiness                                        |
| bom             | built  | nicknames, matching, bundle rules, BOMs, Voice-to-BOM         |
| suppliers       | built  | suppliers, price lists, company accounts and discounts        |
| site            | built  | site surveys, transformers, wire runs, voltage-drop check     |
| plan            | built  | top-down lighting plan, measured runs, installer plan PDF     |
| leads           | built  | lead sources, embeddable website forms, pipeline, convert     |
| scheduling      | built  | appointments, conflict checks, client reminders, iCal feeds   |
| documents       | built  | branded PDFs rendered by the worker and stored in S3          |
| client-links    | built  | homeowner links (no sign-in), sending documents by email/SMS  |
| notifications   | built  | in-app notifications, push, email and SMS to clients          |
| videos          | built  | design videos (motion clips, AI avatar presentations)         |
| billing         | built  | plans, subscriptions (Stripe Billing), trials, monthly limits |
| payments        | built  | Stripe Connect accounts, invoices, client payments            |
| stripe          | built  | the Stripe gateway (real or fake) and webhook signatures      |
| webhooks        | built  | `POST /v1/webhooks/stripe`, stored once, applied by a job     |
| orders          | built  | purchase orders to suppliers, split from the signed BOM       |
| marketplace     | built  | item search with every supplier's offer, carts, checkout      |
| installs        | built  | install jobs, crew, checklists, photos, materials, as-built   |
| handovers       | built  | night walkthrough, aiming, punch list, sign-off, pack PDF     |
| care            | built  | asset register, warranties, service plans, visits, reminders  |
| controls        | built  | smart controllers, zones, schedules, remote control, status   |
| accounts        | built  | deleting an account, closing, restoring and erasing companies |
| ai-permissions  | built  | asking before data goes to outside AI services                |
| content-reports | built  | reports of AI renders and videos, staff review queue          |
| companycam      | built  | CompanyCam account, project links, photo sync                 |

## Request flow

```
client ──Bearer <Firebase ID token>, X-Company-Id──▶ API
  1. request id middleware      X-Request-Id in, out and in every log line
  2. AuthGuard                  verify token → find or create user → check membership → role
  3. PermissionsGuard           @RequirePermissions / @RequirePlatformRoles
  4. ValidationPipe             DTOs (class-validator); 422 validation_failed on error
  5. controller → service       DatabaseService.tenant(tx => ...) sets app.company_id; RLS filters
  6. same transaction           AuditService.record(...) and JobsService.enqueue(...)
  7. ProblemDetailsFilter       any error → RFC 9457 body with a stable code
```

The request context (who, which company, request id) lives in AsyncLocalStorage via
`nestjs-cls` and is read through `RequestContext`. The worker sets the same context for each job,
so services behave the same in both processes.

## Data

PostgreSQL 16 with Drizzle ORM. Schema in `src/database/schema`, migrations in `drizzle/`.
Conventions every business table follows:

- UUID v7 ids (time-ordered; clients may create them offline)
- `company_id`, `created_at/by`, `updated_at/by`, `version` for optimistic concurrency
- soft deletes (`deleted_at`) where undo matters
- RLS policy on `company_id` (see [tenancy](tenancy-and-rls.md))

Media lives in S3 and moves through presigned URLs; see [media](media.md).
