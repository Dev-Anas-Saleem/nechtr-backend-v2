# Development

## Setup

```bash
npm install
cp .env.example .env                  # read automatically by the API, worker and db scripts
docker compose up -d postgres redis minio minio-setup
npm run db:migrate
npm run db:seed                       # demo fixture catalog
npm run start:dev                     # API, http://localhost:3000, Swagger UI at /docs
npm run start:worker:dev              # worker
npm run smoke                         # walks the whole render flow against them
```

See [testing.md](testing.md) for real renders, real sign-in and push.

`docker compose` runs `scripts/db/roles.sql` on first start to create the `nechtr_app` and
`nechtr_system` login roles. If you use your own PostgreSQL, run `npm run db:roles` once.

## Tests

- `npm test`: unit tests next to the code (`*.spec.ts`), no services needed.
- `npm run test:e2e`: tests in `test/` boot the real API (and worker) against PostgreSQL and
  Redis. `test/global-setup.ts` creates the `nechtr_test` database, the roles, applies migrations
  and empties Redis database 1. Defaults are in `test/test-env.ts`; override with env variables.

CI runs format check, lint, type check, unit tests, build, `drizzle-kit check`, the e2e suite
against service containers, and a Docker build.

## Changing the schema

1. Edit `src/database/schema/*.ts`.
2. `npm run db:generate -- --name <what_changed>` writes SQL to `drizzle/`.
3. For a new tenant table, add RLS and grants. Either append them to the generated file or
   create a custom migration: `npx drizzle-kit generate --custom --name <name>_rls`. See
   [tenancy rules](architecture/tenancy-and-rls.md#rules-for-new-tables).
4. `npm run db:migrate`, then add tests.

Never edit a migration that has been merged; add a new one.

## Adding a feature module

1. `src/modules/<area>/` with `<area>.module.ts`, controller, service, DTOs.
2. Controllers: `@Controller({ path: '...', version: '1' })` and a permission decorator on every
   route. Add new permissions to `authz/permissions.ts` and its tests.
3. Services write through `DatabaseService.tenant()` and call `AuditService.record(tx, ...)` in
   the same transaction for every write.
4. Import the module in `app.module.ts` (and `worker.module.ts` if it has job handlers).
5. Other modules use only what your module exports. Do not import another module's tables
   directly for writes.

## Code style

Formatting is automatic and checked in CI, so style never needs a review comment.

- **Prettier** (`.prettierrc`): 2-space indent, 100 columns, single quotes, semicolons,
  trailing commas, LF line endings. Imports are sorted into three groups separated by a blank
  line: Node built-ins, packages, then the project's own files.
- **oxlint** (`.oxlintrc.json`) adds the layout rules Prettier does not cover, through the
  `@stylistic` plugin:
  - a blank line between class members (properties, constructor, methods);
  - a blank line after variable declarations and before `return`;
  - a blank line before and after `if`, `for`, `while`, `try` and `switch` blocks;
  - braces on every `if` and loop body (`curly`).
    It also enforces type-aware correctness rules (`no-floating-promises`, `no-misused-promises`,
    no `any`, no `console`).
- **Decorators** go on their own line, one per line, above the member they annotate.
- `.editorconfig` gives editors the same indentation and line endings.

Before pushing:

```bash
npm run format      # Prettier, whole repo
npm run lint:fix    # oxlint autofixes (blank lines, braces, import order)
```

CI runs `npm run format:check` and `npm run lint` and fails on any difference.
ESM throughout: relative imports end in `.js`.
