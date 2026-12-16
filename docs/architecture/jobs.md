# Job framework

Renders, videos, Voice-to-BOM, imports and notifications are slow and depend on outside
providers, so the API hands them to the worker. The goal: **every job reaches a final state the
contractor can see** (succeeded, failed or cancelled), even when Redis, a provider or a worker fails.

## Moving parts

```
API transaction ─┬─ INSERT jobs (status=queued)
                 └─ INSERT outbox (topic=job.dispatch)        ← same transaction: no job without a dispatch
                          │
worker: OutboxRelay ──────┘ polls outbox (FOR UPDATE SKIP LOCKED) → BullMQ queue → marks published
worker: JobRunner         ← BullMQ delivers {jobId}
          claim: UPDATE jobs SET status=running, attempts+1 WHERE id=? AND status=queued
          run handler (with timeout and AbortSignal)
          succeeded → result | retryable error → queued + delayed outbox row | permanent → failed
worker: JobSweeper (every 30 s)
          past deadline → failed (deadline_exceeded)
          running with no progress → requeue or fail (stalled)
          queued with no pending dispatch → dispatch again (lost queue message)
```

- **PostgreSQL is the source of truth.** Redis only delivers work. Losing Redis loses no jobs.
- **Retries belong to the job table**, not BullMQ (BullMQ `attempts: 1`). Backoff: 5 s, 10 s, 20 s …
  capped at 5 minutes. Each retry is a new outbox row with `available_at` in the future.
- **Duplicate deliveries are harmless**: the claim is conditional on `status = 'queued'`.
- **Queues per kind of work** (`render`, `video`, `voice`, `import`, `notify`, `system`) so a burst
  of videos cannot delay renders.
- **Idempotency**: `JobsService.enqueue` takes the client's `Idempotency-Key`; a repeat returns the
  first job (unique on `company_id, idempotency_key`).

## Adding a job type

1. Register it in `src/modules/jobs/job-definitions.ts` with its queue, attempts and timeouts.
2. Write a handler in the feature module:

   ```ts
   @Injectable()
   @JobHandlerFor('render.generate')
   export class RenderHandler implements JobHandler<RenderPayload> {
     async handle({ job, signal, tenant }: JobContext<RenderPayload>) {
       // call the provider with `signal`, store results with tenant(tx => ...)
       return { renderId };
     }
   }
   ```

   Throw `PermanentJobError` for failures that a retry cannot fix.

3. Provide the handler in a module imported by `WorkerModule`.
4. Enqueue from a service inside the request's transaction:
   `await this.jobs.enqueue(tx, { type: 'render.generate', payload, idempotencyKey })`.
5. Return `202 Accepted` with the job; clients follow `GET /v1/jobs/{id}` (and push, later).

## Still to come

- Provider webhooks (`waiting_provider` → `finalizing`) and polling fallback
- `job.finished` outbox event → push and in-app notification (feature 9)
- Per-provider and per-company concurrency limits, circuit breakers, cost recording
- Firestore mirror of job status for live updates in the app
