import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray } from 'drizzle-orm';

import { AppError } from '../../common/errors/app-error.js';
import { newId } from '../../common/ids.js';
import { RequestContext } from '../../common/request-context.js';
import { APP_ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.js';
import { DatabaseService, type Tx } from '../../database/database.service.js';
import { jobs, outbox } from '../../database/schema/index.js';
import {
  getJobDefinition,
  JOB_DISPATCH_TOPIC,
  type JobDispatchPayload,
  type JobType,
} from './job-definitions.js';

export type JobRow = typeof jobs.$inferSelect;

export interface EnqueueInput {
  type: JobType;
  payload?: Record<string, unknown>;
  /** From the client's Idempotency-Key header: a retried request returns the first job. */
  idempotencyKey?: string;
}

/**
 * Public API of the job framework for feature modules. `enqueue` writes the job row and its
 * dispatch outbox row in the caller's transaction, so a job can never exist without being queued.
 */
@Injectable()
export class JobsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly context: RequestContext,
    @Inject(APP_ENV) private readonly env: Env,
  ) {}

  async enqueue(tx: Tx, input: EnqueueInput): Promise<JobRow> {
    const definition = getJobDefinition(input.type);

    if (!definition) {
      throw new AppError(HttpStatus.INTERNAL_SERVER_ERROR, 'unknown_job_type', input.type);
    }

    const { companyId } = this.context.requireTenant();

    if (input.idempotencyKey) {
      const existing = await this.findByIdempotencyKey(tx, companyId, input.idempotencyKey);

      if (existing) {
        return existing;
      }
    }

    const deadlineSeconds = definition.deadlineSeconds ?? this.env.JOB_DEFAULT_DEADLINE_SECONDS;
    const [job] = await tx
      .insert(jobs)
      .values({
        id: newId(),
        companyId,
        type: input.type,
        queue: definition.queue,
        payload: input.payload ?? {},
        maxAttempts: definition.maxAttempts,
        idempotencyKey: input.idempotencyKey ?? null,
        requestedBy: this.context.actor?.userId ?? null,
        deadlineAt: new Date(Date.now() + deadlineSeconds * 1000),
      })
      .onConflictDoNothing()
      .returning();

    if (!job) {
      // A parallel request with the same idempotency key won the insert.
      const existing = await this.findByIdempotencyKey(tx, companyId, input.idempotencyKey!);

      return existing!;
    }

    const dispatch: JobDispatchPayload = {
      jobId: job.id,
      type: job.type,
      queue: definition.queue,
      attempts: 0,
    };

    await tx.insert(outbox).values({
      id: newId(),
      companyId,
      topic: JOB_DISPATCH_TOPIC,
      payload: { ...dispatch },
    });

    return job;
  }

  /** A job of the current company. */
  async get(id: string): Promise<JobRow> {
    const { companyId } = this.context.requireTenant();
    const [job] = await this.db.tenant((tx) =>
      tx
        .select()
        .from(jobs)
        .where(and(eq(jobs.id, id), eq(jobs.companyId, companyId))),
    );

    if (!job) {
      throw AppError.notFound('job');
    }

    return job;
  }

  /** For feature modules showing the progress of their jobs, inside their transaction. */
  async findMany(tx: Tx, ids: string[]): Promise<Map<string, JobRow>> {
    if (ids.length === 0) {
      return new Map();
    }

    const rows = await tx
      .select()
      .from(jobs)
      .where(inArray(jobs.id, [...new Set(ids)]));

    return new Map(rows.map((row) => [row.id, row]));
  }

  private async findByIdempotencyKey(
    tx: Tx,
    companyId: string,
    key: string,
  ): Promise<JobRow | undefined> {
    const [job] = await tx
      .select()
      .from(jobs)
      .where(and(eq(jobs.companyId, companyId), eq(jobs.idempotencyKey, key)));

    return job;
  }
}
