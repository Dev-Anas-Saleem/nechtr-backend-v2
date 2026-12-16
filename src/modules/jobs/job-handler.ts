import type { Logger } from '@nestjs/common';
import { DiscoveryService } from '@nestjs/core';

import type { Tx } from '../../database/database.service.js';

export interface JobContext<P = Record<string, unknown>> {
  job: {
    id: string;
    type: string;
    companyId: string;
    payload: P;
    /** 1 on the first try. */
    attempt: number;
    maxAttempts: number;
  };
  /** Aborted when the attempt times out or the worker shuts down. Pass it to provider calls. */
  signal: AbortSignal;
  /** Runs `fn` in a transaction scoped to the job's company (RLS applies). */
  tenant<T>(fn: (tx: Tx) => Promise<T>): Promise<T>;
  logger: Logger;
}

/** Implemented by each job type's handler. Return value becomes the job's `result`. */
export interface JobHandler<P = Record<string, unknown>> {
  handle(ctx: JobContext<P>): Promise<Record<string, unknown> | void>;
}

/** Marks a provider as the handler for a job type: `@JobHandlerFor('render.generate')`. */
export const JobHandlerFor = DiscoveryService.createDecorator<string>();

/** Throw to fail a job without retrying (bad input, provider refused the content, etc.). */
export class PermanentJobError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'PermanentJobError';
  }
}
