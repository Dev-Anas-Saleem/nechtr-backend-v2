import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { and, eq, inArray, lt, sql } from 'drizzle-orm';

import { newId } from '../../../common/ids.js';
import { APP_ENV } from '../../../config/config.module.js';
import type { Env } from '../../../config/env.js';
import { DatabaseService } from '../../../database/database.service.js';
import { ACTIVE_JOB_STATUSES, jobs, outbox } from '../../../database/schema/index.js';
import { JOB_DISPATCH_TOPIC, type JobDispatchPayload, type QueueName } from '../job-definitions.js';
import { queueJobFinishedFollowUps } from '../job-follow-ups.js';

const DAY_MS = 24 * 3600 * 1000;

export interface SweepResult {
  deadlineExceeded: number;
  stalledRequeued: number;
  stalledFailed: number;
  redispatched: number;
}

/**
 * Guarantees every job reaches a final state ("a render can't silently vanish"):
 *  1. past its deadline        -> failed (deadline_exceeded)
 *  2. running with no progress -> back to queued with a new dispatch, or failed if out of attempts
 *  3. queued but never picked  -> dispatched again (a lost Redis message is recovered here)
 * Also keeps monthly audit partitions created ahead of time.
 */
@Injectable()
export class JobSweeper implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(JobSweeper.name);

  private sweepTimer?: NodeJS.Timeout;

  private partitionTimer?: NodeJS.Timeout;

  private running?: Promise<unknown>;

  constructor(
    private readonly db: DatabaseService,
    @Inject(APP_ENV) private readonly env: Env,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    await this.ensureAuditPartitions();
    this.sweepTimer = setInterval(() => void this.tick(), this.env.SWEEPER_INTERVAL_MS);
    this.partitionTimer = setInterval(() => void this.ensureAuditPartitions(), DAY_MS);
  }

  async onApplicationShutdown(): Promise<void> {
    clearInterval(this.sweepTimer);
    clearInterval(this.partitionTimer);
    await this.running;
  }

  private async tick(): Promise<void> {
    if (this.running) {
      return;
    }

    try {
      this.running = this.sweep();
      await this.running;
    } catch (error) {
      this.logger.error({ err: error }, 'Sweep failed');
    } finally {
      this.running = undefined;
    }
  }

  async sweep(): Promise<SweepResult> {
    const result = await this.db.system(async (tx) => {
      const expired = await tx
        .update(jobs)
        .set({
          status: 'failed',
          error: {
            code: 'deadline_exceeded',
            message: 'The job did not finish before its deadline',
          },
          finishedAt: new Date(),
          updatedAt: new Date(),
          version: sql`${jobs.version} + 1`,
        })
        .where(and(inArray(jobs.status, [...ACTIVE_JOB_STATUSES]), lt(jobs.deadlineAt, sql`now()`)))
        .returning();

      for (const job of expired) {
        await queueJobFinishedFollowUps(tx, job);
      }

      const stalledBefore = sql`now() - make_interval(secs => ${this.env.JOB_STALLED_AFTER_SECONDS})`;
      const stalled = await tx
        .select()
        .from(jobs)
        .where(and(eq(jobs.status, 'running'), lt(jobs.updatedAt, stalledBefore)))
        .for('update', { skipLocked: true });

      let stalledRequeued = 0;
      let stalledFailed = 0;

      for (const job of stalled) {
        if (job.attempts >= job.maxAttempts) {
          await tx
            .update(jobs)
            .set({
              status: 'failed',
              error: {
                code: 'stalled',
                message: 'The worker stopped responding on the last attempt',
              },
              finishedAt: new Date(),
              updatedAt: new Date(),
              version: sql`${jobs.version} + 1`,
            })
            .where(eq(jobs.id, job.id));
          await queueJobFinishedFollowUps(tx, { ...job, status: 'failed' });
          stalledFailed++;
        } else {
          await tx
            .update(jobs)
            .set({ status: 'queued', updatedAt: new Date(), version: sql`${jobs.version} + 1` })
            .where(eq(jobs.id, job.id));
          await this.dispatch(tx, job);
          stalledRequeued++;
        }
      }

      // Queued for too long with no pending dispatch: the queue message was lost.
      const lostBefore = sql`now() - make_interval(secs => ${this.env.JOB_DISPATCH_LOST_AFTER_SECONDS})`;
      const lost = await tx
        .select()
        .from(jobs)
        .where(
          and(
            eq(jobs.status, 'queued'),
            lt(jobs.updatedAt, lostBefore),
            sql`NOT EXISTS (
              SELECT 1 FROM ${outbox}
              WHERE ${outbox.publishedAt} IS NULL
                AND ${outbox.topic} = ${JOB_DISPATCH_TOPIC}
                AND ${outbox.payload}->>'jobId' = ${jobs.id}::text
            )`,
          ),
        )
        .for('update', { skipLocked: true });

      for (const job of lost) {
        await tx.update(jobs).set({ updatedAt: new Date() }).where(eq(jobs.id, job.id));
        await this.dispatch(tx, job);
      }

      return {
        deadlineExceeded: expired.length,
        stalledRequeued,
        stalledFailed,
        redispatched: lost.length,
      };
    });

    if (Object.values(result).some((count) => count > 0)) {
      this.logger.warn(result, 'Sweeper recovered jobs');
    }

    return result;
  }

  private async dispatch(
    tx: Parameters<Parameters<DatabaseService['system']>[0]>[0],
    job: typeof jobs.$inferSelect,
  ): Promise<void> {
    const payload: JobDispatchPayload = {
      jobId: job.id,
      type: job.type,
      queue: job.queue as QueueName,
      attempts: job.attempts,
    };

    await tx.insert(outbox).values({
      id: newId(),
      companyId: job.companyId,
      topic: JOB_DISPATCH_TOPIC,
      payload: { ...payload },
    });
  }

  async ensureAuditPartitions(): Promise<void> {
    try {
      await this.db.system((tx) => tx.execute(sql`SELECT ensure_audit_partitions(2)`));
    } catch (error) {
      this.logger.error({ err: error }, 'Could not create audit partitions');
    }
  }
}
