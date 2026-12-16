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

| Module                                                                           | Status  | Owns                                                          |
| -------------------------------------------------------------------------------- | ------- | ------------------------------------------------------------- |
| identity                                                                         | built   | users, Firebase token verification, the global auth guard     |
| authz                                                                            | built   | company roles, platform roles, permissions, permissions guard |
| companies                                                                        | built   | companies (tenants), memberships, settings, branding          |
| audit                                                                            | built   | append-only audit events (feature 7)                          |
| jobs                                                                             | built   | job table, outbox, queues, runner, sweeper                    |
| admin                                                                            | started | `/v1/admin` routes for Nechtr staff                           |
| projects                                                                         | built   | projects (one per client property) and their scenes           |
| health                                                                           | built   | liveness and readiness                                        |
| media, catalog, design, rendering, video, bom, suppliers, billing, notifications | planned | see the roadmap phases in the system design                   |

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

Media will live in S3 behind CloudFront with signed URLs (ADR-4 of the system design); the media
module is not built yet.
