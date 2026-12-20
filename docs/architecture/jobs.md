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
          run handler (with timeout and AbortSignal; a heartbeat keeps updated_at fresh)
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
- **Long attempts are not stalls**: while a handler runs, the runner touches the job row every
  third of `JOB_STALLED_AFTER_SECONDS`, so a ten-minute video is only requeued if its worker died.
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

## Telling the user when a job ends

A job type with `notifyOnFinish: true` (today: `render.generate` and `video.generate`) gets one follow-up job,
`notify.job_finished`, written in the **same transaction** that moves it to `succeeded` or `failed`,
whether the runner or the sweeper ends it (`job-follow-ups.ts`). Its idempotency key is
`job.finished:<jobId>`, so it is queued once. The notifications module's handler writes an in-app
notification for the user who started the job and pushes it to their devices through FCM.
The words for each job type live in `describe()` in `job-finished.handler.ts`.

## Domain events

Modules never read each other's tables, so they tell each other what happened with domain events
(`src/modules/jobs/events/`). Events ride the same outbox as jobs:

```
API transaction ─┬─ the change (e.g. UPDATE projects SET stage = 'won')
                 └─ DomainEventsService.publish(tx, { type: 'project.stage_changed', data })
                          → INSERT outbox (topic=domain.event)
worker: OutboxRelay      → one event.deliver job per subscriber (idempotency key event:<id>:<subscriber>)
worker: JobRunner        → EventDeliveryHandler → subscriber.handle(event, ctx)
```

- **Event types and their data** are declared in `DomainEventMap` (`domain-events.ts`), so
  publishers and subscribers share one typed shape.
- **Subscribers** are worker providers marked `@OnDomainEvent(['project.stage_changed'])` and
  implementing `DomainEventSubscriber`. Each delivery is a job, so it gets retries, backoff, a
  deadline and a visible final state like any other job. Delivery is at least once: make
  `handle` safe to repeat.
- **An event is never published for a change that rolled back**, because the outbox row is in the
  same transaction.
- Events today: `customer.created`, `project.stage_changed`. Later phases add `proposal.signed`,
  `payment.succeeded`, `install.completed` and others, and subscribers move the project stage.

## Still to come

- Provider webhooks (`waiting_provider` → `finalizing`) and polling fallback
- Per-provider and per-company concurrency limits, circuit breakers, cost recording
- Firestore mirror of job status for live updates in the app
