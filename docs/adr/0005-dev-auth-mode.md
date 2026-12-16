# 0005: Dev auth mode for local work and tests

**Status:** Accepted, 2026-12-16

## Context

Firebase ID tokens need a Firebase project and a signed-in client. Local development and the
e2e suite should run without either.

## Decision

`AUTH_MODE=dev` swaps the Firebase verifier for one that accepts `dev:<uid>[:<email>]`. The
environment schema refuses `AUTH_MODE=dev` when `NODE_ENV=production`.

## Consequences

- Everything after token verification (user creation, membership, roles, RLS) is exercised by
  tests exactly as in production.
- Staging must use `AUTH_MODE=firebase` with its own Firebase project; it is set per environment,
  so a misconfigured staging would accept dev tokens. Infrastructure code should pin it.
