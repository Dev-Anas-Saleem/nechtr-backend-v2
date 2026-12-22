import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { Worker, type Job as BullJob } from 'bullmq';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { ClsService } from 'nestjs-cls';

import { newId } from '../../../common/ids.js';
import { RedisService } from '../../../common/redis.js';
import { RequestContext, type RequestStore } from '../../../common/request-context.js';
import { APP_ENV } from '../../../config/config.module.js';
import type { Env } from '../../../config/env.js';
import { DatabaseService } from '../../../database/database.service.js';
import {
  ACTIVE_JOB_STATUSES,
  companies,
  jobs,
  outbox,
  type JobError,
} from '../../../database/schema/index.js';
import {
  getJobDefinition,
  JOB_DISPATCH_TOPIC,
  QUEUES,
  retryDelayMs,
  type JobDispatchPayload,
  type QueueName,
} from '../job-definitions.js';
import { queueJobFinishedFollowUps } from '../job-follow-ups.js';
import { PermanentJobError } from '../job-handler.js';
import { JobHandlerRegistry } from './job-handler-registry.service.js';
import { QUEUE_PREFIX } from './queue-registry.service.js';

type JobRow = typeof jobs.$inferSelect;

class AttemptTimeoutError extends Error {
  constructor(seconds: number) {
    super(`Attempt timed out after ${seconds} s`);
  }
}

/**
 * Consumes BullMQ queues and runs job handlers. The job row is the source of truth:
 * claim (queued -> running) is a conditional update, so a duplicate delivery does nothing, and
 * every outcome is written back: succeeded, retry scheduled through the outbox, or failed.
 */
@Injectable()
export class JobRunner implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(JobRunner.name);

  private readonly workers: Worker[] = [];

  private readonly shutdown = new AbortController();

  constructor(
    private readonly db: DatabaseService,
    private readonly redis: RedisService,
    private readonly handlers: JobHandlerRegistry,
    private readonly cls: ClsService<RequestStore>,
    private readonly context: RequestContext,
    @Inject(APP_ENV) private readonly env: Env,
  ) {}

  onApplicationBootstrap(): void {
    for (const queue of QUEUES) {
      this.workers.push(this.createWorker(queue));
    }
  }

  async onApplicationShutdown(): Promise<void> {
    // Stop taking work, let running attempts finish (BullMQ waits), then abort stragglers.
    const closing = Promise.all(this.workers.map((worker) => worker.close()));
    const timer = setTimeout(() => this.shutdown.abort(), 25_000);

    await closing;
    clearTimeout(timer);
  }

  private createWorker(queue: QueueName): Worker {
    const worker = new Worker(
      queue,
      (bullJob: BullJob<{ jobId: string }>) => this.run(bullJob.data.jobId),
      {
        connection: this.redis.createConnection(),
        prefix: QUEUE_PREFIX,
        concurrency: this.env.WORKER_CONCURRENCY,
      },
    );

    worker.on('error', (error) => this.logger.error({ err: error, queue }, 'Queue worker error'));

    return worker;
  }

  /** Runs one attempt of a job. Public so tests and tools can drive a job without Redis. */
  async run(jobId: string): Promise<void> {
    const job = await this.claim(jobId);

    if (!job) {
      this.logger.debug({ jobId }, 'Job not claimable (already running, finished or cancelled)');

      return;
    }

    if (job.type !== 'stripe.event' && (await this.companyClosed(job.companyId))) {
      // Money that still arrives is recorded; nothing else happens for a closed company.
      await this.fail(job, { code: 'company_closed', message: 'The company was closed' });

      return;
    }

    const definition = getJobDefinition(job.type);
    const handler = this.handlers.get(job.type);

    if (!definition || !handler) {
      await this.fail(job, { code: 'no_handler', message: `No handler for job type ${job.type}` });

      return;
    }

    const attemptAbort = new AbortController();
    const signal = AbortSignal.any([attemptAbort.signal, this.shutdown.signal]);
    const timeoutSeconds = definition.attemptTimeoutSeconds;
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        attemptAbort.abort();
        reject(new AttemptTimeoutError(timeoutSeconds));
      }, timeoutSeconds * 1000);
    });

    const logger = new Logger(`job:${job.type}`);
    const heartbeat = this.startHeartbeat(job);

    try {
      const result = await this.cls.run(async () => {
        this.context.setTenant({ companyId: job.companyId, role: null });

        return Promise.race([
          handler.handle({
            job: {
              id: job.id,
              type: job.type,
              companyId: job.companyId,
              payload: job.payload,
              attempt: job.attempts,
              maxAttempts: job.maxAttempts,
            },
            signal,
            tenant: (fn) => this.db.tenant(fn, { companyId: job.companyId, userId: null }),
            logger,
          }),
          timeout,
        ]);
      });

      await this.succeed(job, result ?? {});
    } catch (error) {
      await this.handleFailure(job, error);
    } finally {
      clearTimeout(timer);
      clearInterval(heartbeat);
    }
  }

  /**
   * Keeps a long attempt (a video that takes ten minutes) from looking stalled to the sweeper:
   * touches the job row a few times per JOB_STALLED_AFTER_SECONDS while the handler runs. Only
   * this attempt's row is touched, and a missed beat is only logged.
   */
  private startHeartbeat(job: JobRow): NodeJS.Timeout {
    const everyMs = Math.max(250, (this.env.JOB_STALLED_AFTER_SECONDS * 1000) / 3);
    const timer = setInterval(() => {
      this.db
        .system((tx) =>
          tx
            .update(jobs)
            .set({ updatedAt: new Date() })
            .where(
              and(eq(jobs.id, job.id), eq(jobs.status, 'running'), eq(jobs.attempts, job.attempts)),
            ),
        )
        .catch((error: unknown) =>
          this.logger.warn({ err: error, jobId: job.id }, 'Job heartbeat failed'),
        );
    }, everyMs);

    timer.unref();

    return timer;
  }

  private async companyClosed(companyId: string): Promise<boolean> {
    const [company] = await this.db.system((tx) =>
      tx
        .select({ deletedAt: companies.deletedAt })
        .from(companies)
        .where(eq(companies.id, companyId)),
    );

    return Boolean(company?.deletedAt);
  }

  private async claim(jobId: string): Promise<JobRow | undefined> {
    const [job] = await this.db.system((tx) =>
      tx
        .update(jobs)
        .set({
          status: 'running',
          attempts: sql`${jobs.attempts} + 1`,
          startedAt: sql`coalesce(${jobs.startedAt}, now())`,
          updatedAt: new Date(),
          version: sql`${jobs.version} + 1`,
        })
        .where(and(eq(jobs.id, jobId), eq(jobs.status, 'queued')))
        .returning(),
    );

    return job;
  }

  private async succeed(job: JobRow, result: Record<string, unknown>): Promise<void> {
    await this.finish(job, { status: 'succeeded', result, error: null });
    this.logger.log({ jobId: job.id, type: job.type, attempt: job.attempts }, 'Job succeeded');
  }

  private async fail(job: JobRow, error: JobError): Promise<void> {
    await this.finish(job, { status: 'failed', error });
    this.logger.warn({ jobId: job.id, type: job.type, error }, 'Job failed');
  }

  private async finish(
    job: JobRow,
    values: {
      status: 'succeeded' | 'failed';
      result?: Record<string, unknown>;
      error: JobError | null;
    },
  ): Promise<void> {
    await this.db.system(async (tx) => {
      const [finished] = await tx
        .update(jobs)
        .set({
          ...values,
          finishedAt: new Date(),
          updatedAt: new Date(),
          version: sql`${jobs.version} + 1`,
        })
        .where(and(eq(jobs.id, job.id), inArray(jobs.status, [...ACTIVE_JOB_STATUSES])))
        .returning();

      if (finished) {
        await queueJobFinishedFollowUps(tx, finished);
      }
    });
  }

  private async handleFailure(job: JobRow, error: unknown): Promise<void> {
    const permanent = error instanceof PermanentJobError;
    const jobError: JobError = {
      code: permanent
        ? error.code
        : error instanceof AttemptTimeoutError
          ? 'attempt_timeout'
          : 'handler_error',
      message: error instanceof Error ? error.message : String(error),
      retryable: !permanent,
    };

    if (permanent || job.attempts >= job.maxAttempts) {
      await this.fail(job, jobError);

      return;
    }

    const availableAt = new Date(Date.now() + retryDelayMs(job.attempts));

    await this.db.system(async (tx) => {
      const [requeued] = await tx
        .update(jobs)
        .set({
          status: 'queued',
          error: jobError,
          updatedAt: new Date(),
          version: sql`${jobs.version} + 1`,
        })
        .where(and(eq(jobs.id, job.id), eq(jobs.status, 'running')))
        .returning({ id: jobs.id });

      if (!requeued) {
        return;
      }

      const dispatch: JobDispatchPayload = {
        jobId: job.id,
        type: job.type,
        queue: job.queue as QueueName,
        attempts: job.attempts,
      };

      await tx.insert(outbox).values({
        id: newId(),
        companyId: job.companyId,
        topic: JOB_DISPATCH_TOPIC,
        payload: { ...dispatch },
        availableAt,
      });
    });
    this.logger.warn(
      {
        jobId: job.id,
        type: job.type,
        attempt: job.attempts,
        retryAt: availableAt,
        error: jobError,
      },
      'Job attempt failed; retry scheduled',
    );
  }
}
