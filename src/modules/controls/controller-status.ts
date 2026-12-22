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
import { lightingControllers } from '../../database/schema/index.js';
import { JobHandlerFor, type JobContext, type JobHandler } from '../jobs/job-handler.js';
import { insertQueuedJob } from '../jobs/job-insert.js';
import { ControllerState } from './controller-state.js';
import { ControllerProviderError } from './providers/controller-provider.js';
import { ControllerProviders } from './providers/controller-providers.js';

const BATCH = 500;

export interface ControllerCheckPayload {
  controllerId: string;
}

/**
 * Worker side: every CONTROL_STATUS_INTERVAL_MS, queues a `controller.check` job for each linked
 * controller in every company that hasn't been checked for that long. Rows are locked (SKIP
 * LOCKED) and last_checked_at is set as the check is queued, so two workers never queue the same
 * one.
 */
@Injectable()
export class ControllerStatusScanner implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(ControllerStatusScanner.name);

  private timer?: NodeJS.Timeout;

  private running?: Promise<unknown>;

  constructor(
    private readonly db: DatabaseService,
    @Inject(APP_ENV) private readonly env: Env,
  ) {}

  onApplicationBootstrap(): void {
    this.timer = setInterval(() => void this.tick(), this.env.CONTROL_STATUS_INTERVAL_MS);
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
      this.logger.error({ err: error }, 'Controller status scan failed');
    } finally {
      this.running = undefined;
    }
  }

  /** Queues the checks that are due (deliberate cross-company work). Returns how many. */
  async scan(): Promise<number> {
    const interval = this.env.CONTROL_STATUS_INTERVAL_MS;
    // Half the interval, so a check queued a little late in one tick is still due in the next.
    const due = new Date(Date.now() - interval / 2);

    return this.db.system(async (tx) => {
      const { rows } = await tx.execute<{ id: string; company_id: string }>(sql`
        SELECT id, company_id FROM lighting_controllers
        WHERE status = 'linked' AND (last_checked_at IS NULL OR last_checked_at < ${due})
          AND EXISTS (SELECT 1 FROM companies c WHERE c.id = company_id AND c.deleted_at IS NULL)
        ORDER BY last_checked_at NULLS FIRST
        LIMIT ${BATCH}
        FOR UPDATE SKIP LOCKED
      `);

      for (const row of rows) {
        const checkedAt = new Date();

        await tx
          .update(lightingControllers)
          .set({ lastCheckedAt: checkedAt })
          .where(eq(lightingControllers.id, row.id));
        await insertQueuedJob(tx, {
          companyId: row.company_id,
          type: 'controller.check',
          payload: { controllerId: row.id } satisfies ControllerCheckPayload,
          idempotencyKey: `controller.check:${row.id}:${checkedAt.toISOString()}`,
        });
      }

      if (rows.length > 0) {
        this.logger.log({ queued: rows.length }, 'Controller checks queued');
      }

      return rows.length;
    });
  }
}

/** Asks one controller how it is, and records it (see ControllerState). */
@Injectable()
@JobHandlerFor('controller.check')
export class ControllerCheckHandler implements JobHandler<ControllerCheckPayload> {
  constructor(
    private readonly providers: ControllerProviders,
    private readonly state: ControllerState,
  ) {}

  async handle(ctx: JobContext<ControllerCheckPayload>): Promise<Record<string, unknown>> {
    const [controller] = await ctx.tenant((tx) =>
      tx
        .select()
        .from(lightingControllers)
        .where(eq(lightingControllers.id, ctx.job.payload.controllerId)),
    );

    if (!controller || controller.status !== 'linked') {
      return { done: false, reason: 'not linked' };
    }

    if (!this.providers.has(controller.provider)) {
      return { done: false, reason: `provider ${controller.provider} not set up here` };
    }

    let status = null;

    try {
      status = await this.providers
        .get(controller.provider)
        .status(controller.externalId, ctx.signal);
    } catch (error) {
      const retryable = !(error instanceof ControllerProviderError) || error.retryable;

      if (retryable && ctx.job.attempt < ctx.job.maxAttempts) {
        throw error;
      }

      // device_offline, or the maker's cloud kept failing: treat as not answering.
      ctx.logger.warn({ err: error, controllerId: controller.id }, 'Controller check failed');
    }

    const connection = await ctx.tenant((tx) => this.state.applyInTx(tx, controller.id, status));

    return { controllerId: controller.id, connection };
  }
}
