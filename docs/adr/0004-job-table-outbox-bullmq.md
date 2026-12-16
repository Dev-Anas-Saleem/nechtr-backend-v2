# 0004: Job table + transactional outbox + BullMQ, retries owned by the table

**Status:** Accepted, 2026-12-16 (implements ADR-5 of the system design)

## Context

"A render can't silently vanish." A job must never exist without being queued, and a lost Redis
message or a crashed worker must not leave a job hanging.

## Decision

- The job row and an outbox row are written in the API's transaction.
- A relay in the worker publishes outbox rows to BullMQ (one BullMQ job per outbox row id).
- The runner claims with a conditional update, so duplicates are no-ops.
- Retries are new outbox rows with a delay; BullMQ's own retries are off.
- A sweeper enforces deadlines, recovers stalled attempts and redispatches lost messages.

## Consequences

- Up to one poll interval (1 s) of extra latency before a job starts; acceptable against a
  ~60 s render.
- One retry mechanism to reason about, visible in SQL.
- Outbox polling adds light, constant load on PostgreSQL; `LISTEN/NOTIFY` can cut latency later.
