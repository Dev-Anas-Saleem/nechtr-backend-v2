# Nechtr backend

Backend for Nechtr, the app that lets landscape lighting contractors photograph a client's yard,
place fixtures and show a photorealistic night render in minutes, then turn the design into a
bill of materials and orders.

One TypeScript codebase (NestJS modular monolith) built into one Docker image that runs as two
processes: the **API** (versioned REST under `/v1`) and the **worker** (async jobs such as renders
and videos). PostgreSQL is the system of record, with row-level security per company. Redis
carries the job queue. Firebase handles sign-in.

## Quick start

Needs Node 22 and Docker.

```bash
npm install
cp .env.example .env
docker compose up -d postgres redis   # PostgreSQL 16 + Redis 7
npm run db:migrate                    # apply migrations
npm run start:dev                     # API on http://localhost:3000
npm run start:worker:dev              # worker (second terminal)
```

Then:

```bash
curl localhost:3000/health/ready
curl -H 'Authorization: Bearer dev:sara:sara@example.com' localhost:3000/v1/me
open http://localhost:3000/docs       # OpenAPI / Swagger UI
```

`AUTH_MODE=dev` accepts `dev:<uid>[:<email>]` tokens so you can work without Firebase. It is
refused in production. To run the whole stack in containers: `docker compose --profile app up --build`.

## Scripts

| Script                                   | What it does                                     |
| ---------------------------------------- | ------------------------------------------------ |
| `npm run start:dev` / `start:worker:dev` | API / worker with reload                         |
| `npm run build`                          | Compile to `dist/`                               |
| `npm run lint` / `typecheck` / `format`  | oxlint (type-aware), tsc, Prettier               |
| `npm test`                               | Unit tests (no database)                         |
| `npm run test:e2e`                       | End-to-end tests against PostgreSQL and Redis    |
| `npm run db:generate`                    | Generate a migration from schema changes         |
| `npm run db:migrate`                     | Apply migrations (uses `DATABASE_MIGRATION_URL`) |
| `npm run openapi:export`                 | Write `openapi.json` for client generation       |

## Layout

```
src/
  main.ts, worker.ts          entry points for the two processes
  app.module.ts               API process modules
  worker.module.ts            worker process modules
  core.module.ts              shared infrastructure: config, logging, request context, database
  config/                     environment schema (validated at boot)
  common/                     errors (RFC 9457), request context, ids, Redis
  database/                   Drizzle schema, DatabaseService (tenant/system), migration runner
  modules/
    identity/                 Firebase token verification, users, auth guard, GET /v1/me
    authz/                    roles, permissions, decorators, permissions guard
    companies/                companies (tenants), memberships, settings
    audit/                    append-only audit history
    jobs/                     job framework: API side + worker side (relay, runner, sweeper)
    admin/                    /v1/admin routes for Nechtr staff
    health/                   liveness and readiness probes
drizzle/                      SQL migrations (generated + hand-written RLS)
test/                         end-to-end tests
docs/                         architecture, ADRs, conventions, operations
```

## Documentation

Start at [docs/README.md](docs/README.md).
