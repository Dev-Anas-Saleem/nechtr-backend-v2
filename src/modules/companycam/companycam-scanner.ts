import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';

import { APP_ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.js';
import { DatabaseService } from '../../database/database.service.js';
import { companycamProjectLinks } from '../../database/schema/index.js';
import { insertQueuedJob } from '../jobs/job-insert.js';
import type { CompanyCamSyncPayload } from './companycam-links.service.js';

const BATCH = 500;

/**
 * Worker side: every COMPANYCAM_SYNC_INTERVAL_MS, queues a sync for each automatic link that had
 * none for that long. Webhooks bring photos in within seconds; this finds what they miss, because
 * CompanyCam turns a webhook off after repeated errors. Finished jobs and lost ones are left out.
 */
@Injectable()
export class CompanyCamScanner implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(CompanyCamScanner.name);

  private timer?: NodeJS.Timeout;

  private running?: Promise<unknown>;

  constructor(
    private readonly db: DatabaseService,
    @Inject(APP_ENV) private readonly env: Env,
  ) {}

  onApplicationBootstrap(): void {
    this.timer = setInterval(() => void this.tick(), this.env.COMPANYCAM_SYNC_INTERVAL_MS);
  }

  async onApplicationShutdown(): Promise<void> {
    clearInterval(this.timer);
    await this.running;
  }

  private async tick(): Promise<void> {
    if (this.running) {
      return;
    }

    try {
      this.running = this.scan();
      await this.running;
    } catch (error) {
      this.logger.error({ err: error }, 'CompanyCam scan failed');
    } finally {
      this.running = undefined;
    }
  }

  /** Queues the syncs that are due (deliberate cross-company work). Returns how many. */
  async scan(): Promise<number> {
    // Half the interval, so a sync queued a little late in one tick is still due in the next.
    const due = new Date(Date.now() - this.env.COMPANYCAM_SYNC_INTERVAL_MS / 2);

    return this.db.system(async (tx) => {
      const { rows } = await tx.execute<{ id: string; company_id: string }>(sql`
        SELECT l.id, l.company_id
        FROM companycam_project_links l
        JOIN companycam_connections c ON c.company_id = l.company_id AND c.status = 'active'
        JOIN companies o ON o.id = l.company_id AND o.deleted_at IS NULL
        JOIN projects p ON p.id = l.project_id AND p.deleted_at IS NULL
          AND p.stage NOT IN ('handed_over', 'in_service', 'lost')
        WHERE l.auto_sync AND (l.last_queued_at IS NULL OR l.last_queued_at < ${due})
        ORDER BY l.last_queued_at NULLS FIRST
        LIMIT ${BATCH}
        FOR UPDATE OF l SKIP LOCKED
      `);

      for (const row of rows) {
        const queuedAt = new Date();
        const job = await insertQueuedJob(tx, {
          companyId: row.company_id,
          type: 'companycam.sync',
          payload: { linkId: row.id } satisfies CompanyCamSyncPayload,
          idempotencyKey: `companycam.sync:${row.id}:${queuedAt.toISOString()}`,
        });

        await tx
          .update(companycamProjectLinks)
          .set({ lastQueuedAt: queuedAt, ...(job && { syncJobId: job.id }) })
          .where(eq(companycamProjectLinks.id, row.id));
      }

      if (rows.length > 0) {
        this.logger.log({ queued: rows.length }, 'CompanyCam syncs queued');
      }

      return rows.length;
    });
  }
}
