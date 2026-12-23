# Architecture decision records

Repository-level decisions. Product-level decisions (modular monolith, PostgreSQL, Firebase for
auth, S3 media, job table + BullMQ, provider adapters, one Flutter codebase for mobile and web) are
recorded as ADR-1 to ADR-8 in the system design document; the ones below implement or refine them.

| #                                                    | Decision                                                                           | Status   |
| ---------------------------------------------------- | ---------------------------------------------------------------------------------- | -------- |
| [0001](0001-nestjs-12-esm.md)                        | NestJS 12 on Node 22, ESM, Vitest, oxlint                                          | Accepted |
| [0002](0002-drizzle-and-sql-migrations.md)           | Drizzle ORM with SQL migrations in the repo                                        | Accepted |
| [0003](0003-rls-with-two-database-roles.md)          | RLS with an app role and a system role                                             | Accepted |
| [0004](0004-job-table-outbox-bullmq.md)              | Job table + transactional outbox + BullMQ, retries in the table                    | Accepted |
| [0005](0005-dev-auth-mode.md)                        | Dev auth mode for local work and tests                                             | Accepted |
| [0006](0006-own-e-signature.md)                      | Our own e-signature instead of DocuSign                                            | Accepted |
| [0007](0007-voltage-drop-model.md)                   | Voltage drop computed live from a constant-power model                             | Accepted |
| [0008](0008-lighting-plan-geometry.md)               | Plan stores geometry; the survey stays the electrical input                        | Accepted |
| [0009](0009-scheduling-conflicts-reminders-feeds.md) | Scheduling: locked conflict checks, scanned reminders, hashed feeds                | Accepted |
| [0010](0010-design-videos.md)                        | Design videos: one job type, runner heartbeat, frozen inputs                       | Accepted |
| [0011](0011-stripe-billing-and-connect.md)           | Stripe Billing for plans, Connect direct charges for client payments               | Accepted |
| [0012](0012-delivery-workflow.md)                    | Orders split from the signed BOM, offline-safe installs, on-site sign-off          | Accepted |
| [0013](0013-client-care.md)                          | Client care: property asset register, frozen agreements, scanned reminders         | Accepted |
| [0014](0014-smart-controls-provider-adapter.md)      | Smart controls: provider adapters, commands as jobs, programs pushed whole         | Accepted |
| [0015](0015-marketplace-on-purchase-orders.md)       | Marketplace: a read model over the catalog, checkout makes purchase orders         | Accepted |
| [0016](0016-lead-form-embed.md)                      | Website lead form: served by the API, embedded as an iframe by one script          | Accepted |
| [0019](0019-account-deletion-and-company-closing.md) | Accounts deleted at once, closed companies erased after a wait by one SQL function | Accepted |
| [0017](0017-team-invites.md)                         | Team invites: a signed link is the key, open invites hold seats                    | Accepted |
| [0018](0018-companycam-sync.md)                      | CompanyCam: OAuth per company, photos copied in by a resumable job                 | Accepted |
| [0020](0020-ai-permissions.md)                       | Each person allows each AI feature; the worker checks again before sending         | Accepted |
