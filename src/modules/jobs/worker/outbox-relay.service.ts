import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { and, asc, eq, isNull, lte, sql } from 'drizzle-orm';

import { APP_ENV } from '../../../config/config.module.js';
import type { Env } from '../../../config/env.js';
import { DatabaseService, type Tx } from '../../../database/database.service.js';
import { outbox } from '../../../database/schema/index.js';
import { DOMAIN_EVENT_TOPIC, type DomainEvent } from '../events/domain-events.js';
import { fanOutEvent } from '../events/event-fan-out.js';
import { EventSubscriberRegistry } from '../events/event-subscriber-registry.service.js';
import { JOB_DISPATCH_TOPIC, type JobDispatchPayload } from '../job-definitions.js';
import { QueueRegistry } from './queue-registry.service.js';

const BATCH_SIZE = 100;

/**
 * Publishes outbox rows. Polls PostgreSQL, hands job dispatches to BullMQ, fans domain events out
 * to their subscribers as delivery jobs, and marks rows published.
 * Several workers can run it at once: rows are claimed with FOR UPDATE SKIP LOCKED. If Redis
 * is down, rows stay unpublished and are retried on the next tick; nothing is lost.
 */
@Injectable()
export class OutboxRelay implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(OutboxRelay.name);

  private timer?: NodeJS.Timeout;

  private running?: Promise<number>;

  constructor(
    private readonly db: DatabaseService,
    private readonly queues: QueueRegistry,
    private readonly subscribers: EventSubscriberRegistry,
    @Inject(APP_ENV) private readonly env: Env,
  ) {}

  onApplicationBootstrap(): void {
    this.timer = setInterval(() => void this.tick(), this.env.OUTBOX_POLL_INTERVAL_MS);
  }

  async onApplicationShutdown(): Promise<void> {
    clearInterval(this.timer);
    await this.running;
  }

  private async tick(): Promise<void> {
    if (this.running) {
      return;
    }

    this.running = this.relayBatch();

    try {
      await this.running;
    } catch (error) {
      this.logger.error({ err: error }, 'Outbox relay tick failed');
    } finally {
      this.running = undefined;
    }
  }

  /** Publishes up to one batch of due rows. Returns how many were published. */
  async relayBatch(): Promise<number> {
    return this.db.system(async (tx) => {
      const rows = await tx
        .select()
        .from(outbox)
        .where(and(isNull(outbox.publishedAt), lte(outbox.availableAt, sql`now()`)))
        .orderBy(asc(outbox.availableAt))
        .limit(BATCH_SIZE)
        .for('update', { skipLocked: true });

      let published = 0;

      for (const row of rows) {
        try {
          if (row.topic === DOMAIN_EVENT_TOPIC) {
            // A savepoint, so a failed fan-out leaves the rest of the batch intact.
            await tx.transaction((sp) => this.fanOut(sp, row.payload));
          } else {
            await this.publish(row.id, row.topic, row.payload);
          }

          await tx.update(outbox).set({ publishedAt: new Date() }).where(eq(outbox.id, row.id));
          published++;
        } catch (error) {
          this.logger.warn({ err: error, outboxId: row.id }, 'Outbox publish failed; will retry');
          await tx
            .update(outbox)
            .set({ attempts: sql`${outbox.attempts} + 1`, lastError: String(error) })
            .where(eq(outbox.id, row.id));
        }
      }

      return published;
    });
  }

  /** Domain events become one delivery job per subscriber, dispatched by later relay ticks. */
  private async fanOut(tx: Tx, payload: Record<string, unknown>): Promise<void> {
    const event = payload as unknown as DomainEvent;

    await fanOutEvent(tx, event, this.subscribers.subscribersOf(event.type));
  }

  private async publish(
    outboxId: string,
    topic: string,
    payload: Record<string, unknown>,
  ): Promise<void> {
    if (topic !== JOB_DISPATCH_TOPIC) {
      throw new Error(`No publisher for outbox topic ${topic}`);
    }

    const dispatch = payload as unknown as JobDispatchPayload;

    await this.queues.get(dispatch.queue).add(
      dispatch.type,
      { jobId: dispatch.jobId },
      {
        // One BullMQ job per outbox row: re-publishing the same row is ignored by BullMQ, and a
        // duplicate delivery of a job is harmless because the runner claims it conditionally.
        jobId: outboxId,
        attempts: 1, // Retries are owned by the job table, not BullMQ.
        removeOnComplete: { age: 24 * 3600, count: 10_000 },
        removeOnFail: { age: 7 * 24 * 3600 },
      },
    );
  }
}
