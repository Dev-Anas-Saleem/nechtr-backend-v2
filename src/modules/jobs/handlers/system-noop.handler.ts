import { setTimeout as sleep } from 'node:timers/promises';

import { Injectable } from '@nestjs/common';

import {
  JobHandlerFor,
  PermanentJobError,
  type JobContext,
  type JobHandler,
} from '../job-handler.js';

interface NoopPayload {
  /** Test hooks: fail this many attempts first, or fail permanently. */
  failTimes?: number;
  failPermanently?: boolean;
  /** Test hook: take this long, like a slow provider. */
  delayMs?: number;
  echo?: unknown;
}

/** Proves the pipeline end to end: API -> outbox -> relay -> BullMQ -> worker -> job row. */
@Injectable()
@JobHandlerFor('system.noop')
export class SystemNoopHandler implements JobHandler<NoopPayload> {
  async handle(ctx: JobContext<NoopPayload>): Promise<Record<string, unknown>> {
    const { payload, attempt } = ctx.job;

    if (payload.delayMs) {
      await sleep(Math.min(payload.delayMs, 10_000), undefined, { signal: ctx.signal });
    }

    if (payload.failPermanently) {
      throw new PermanentJobError('noop_refused', 'Asked to fail permanently');
    }

    if (payload.failTimes && attempt <= payload.failTimes) {
      throw new Error(`Planned failure on attempt ${attempt}`);
    }

    return { ok: true, attempt, echo: payload.echo ?? null };
  }
}
