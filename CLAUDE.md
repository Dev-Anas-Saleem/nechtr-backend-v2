# Working in this repo

- Read docs/README.md first. Architecture: docs/architecture/overview.md.
- ESM: relative imports end in `.js`. No path aliases.
- Every company-scoped route uses `@RequirePermissions(...)`; writes go through
  `DatabaseService.tenant()` and call `AuditService.record(tx, ...)` in the same transaction.
- Use `DatabaseService.system()` only for deliberate cross-company work.
- New tenant tables need RLS, grants and a test in test/tenancy.e2e-spec.ts.
- Async work: register in job-definitions.ts, handler with `@JobHandlerFor`, enqueue inside the
  request's transaction.
- Formatting: run `npm run format && npm run lint:fix`; rules in docs/development.md#code-style.
- Before pushing: `npm run format:check && npm run lint && npm run typecheck && npm test && npm run test:e2e`.
