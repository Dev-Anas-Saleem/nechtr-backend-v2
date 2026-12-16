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
  echo?: unknown;
}

/** Proves the pipeline end to end: API -> outbox -> relay -> BullMQ -> worker -> job row. */
@Injectable()
@JobHandlerFor('system.noop')
export class SystemNoopHandler implements JobHandler<NoopPayload> {
  handle(ctx: JobContext<NoopPayload>): Promise<Record<string, unknown>> {
    const { payload, attempt } = ctx.job;

    if (payload.failPermanently) {
      return Promise.reject(new PermanentJobError('noop_refused', 'Asked to fail permanently'));
    }

    if (payload.failTimes && attempt <= payload.failTimes) {
      return Promise.reject(new Error(`Planned failure on attempt ${attempt}`));
    }

    return Promise.resolve({ ok: true, attempt, echo: payload.echo ?? null });
  }
}
