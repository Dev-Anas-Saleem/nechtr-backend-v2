# 0001: NestJS 12 on Node 22, ESM, Vitest, oxlint

**Status:** Accepted, 2026-12-16

## Context

The system design picks NestJS for its module system. NestJS 12 ships as ES modules only, and
its official starter uses Vitest and oxlint.

## Decision

Node 22 LTS, TypeScript 6 (strict, `noUncheckedIndexedAccess`), `"type": "module"` with
`nodenext` resolution, Vitest for unit and e2e tests, oxlint with type-aware rules, Prettier.

## Consequences

- Relative imports carry a `.js` suffix. No path aliases, to keep runtime resolution simple.
- TypeScript 7 (native compiler) is out but typescript-eslint and ts tooling do not support it
  yet; revisit when they do.
- oxlint is much faster than ESLint but has fewer plugins; module-boundary rules use
  `no-restricted-imports` patterns for now.
