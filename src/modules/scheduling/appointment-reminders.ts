import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { and, eq, isNull, lte, sql } from 'drizzle-orm';

import { APP_ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.js';
import { DatabaseService } from '../../database/database.service.js';
import { appointments } from '../../database/schema/index.js';
import { JobHandlerFor, type JobContext, type JobHandler } from '../jobs/job-handler.js';
import { insertQueuedJob } from '../jobs/job-insert.js';
import { AppointmentClients } from './appointment-clients.js';

const BATCH = 200;

export interface AppointmentRemindPayload {
  appointmentId: string;
  /** The start time the reminder was for. A moved appointment gets a new reminder. */
  startsAt: string;
}

/**
 * Worker side: every minute, queues an `appointment.remind` job for each appointment whose client
 * reminder is due. Each appointment is claimed once per start time (reminder_queued_at), across
 * every worker, and the job's idempotency key makes a double claim harmless.
 */
@Injectable()
export class AppointmentReminderScanner implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(AppointmentReminderScanner.name);

  private timer?: NodeJS.Timeout;

  private running?: Promise<unknown>;

  constructor(
    private readonly db: DatabaseService,
    @Inject(APP_ENV) private readonly env: Env,
  ) {}

  onApplicationBootstrap(): void {
    this.timer = setInterval(() => void this.tick(), this.env.APPOINTMENT_REMINDER_INTERVAL_MS);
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
      this.logger.error({ err: error }, 'Reminder scan failed');
    } finally {
      this.running = undefined;
    }
  }

  /** Claims due reminders across every company (deliberate system work). Returns how many. */
  async scan(): Promise<{ queued: number; tooLate: number }> {
    return this.db.system(async (tx) => {
      const due = await tx
        .select()
        .from(appointments)
        .where(
          and(
            eq(appointments.status, 'scheduled'),
            isNull(appointments.reminderQueuedAt),
            lte(appointments.reminderDueAt, sql`now()`),
            sql`EXISTS (SELECT 1 FROM companies c WHERE c.id = ${appointments.companyId} AND c.deleted_at IS NULL)`,
          ),
        )
        .orderBy(appointments.reminderDueAt)
        .limit(BATCH)
        .for('update', { skipLocked: true });
      let queued = 0;
      let tooLate = 0;

      for (const row of due) {
        await tx
          .update(appointments)
          .set({ reminderQueuedAt: new Date() })
          .where(eq(appointments.id, row.id));

        // The worker was down past the start: a reminder now would only confuse.
        if (row.startsAt.getTime() <= Date.now()) {
          tooLate++;
          continue;
        }

        const payload: AppointmentRemindPayload = {
          appointmentId: row.id,
          startsAt: row.startsAt.toISOString(),
        };

        await insertQueuedJob(tx, {
          companyId: row.companyId,
          type: 'appointment.remind',
          payload: { ...payload },
          idempotencyKey: `appointment.remind:${row.id}:${row.startsAt.getTime()}`,
        });
        queued++;
      }

      if (due.length > 0) {
        this.logger.log({ queued, tooLate }, 'Appointment reminders queued');
      }

      return { queued, tooLate };
    });
  }
}

/** Texts or emails the client a reminder, if the appointment is still on at the same time. */
@Injectable()
@JobHandlerFor('appointment.remind')
export class AppointmentRemindHandler implements JobHandler<AppointmentRemindPayload> {
  constructor(private readonly clients: AppointmentClients) {}

  async handle(ctx: JobContext<AppointmentRemindPayload>): Promise<Record<string, unknown>> {
    const { appointmentId, startsAt } = ctx.job.payload;

    return ctx.tenant(async (tx) => {
      const [row] = await tx
        .select()
        .from(appointments)
        .where(eq(appointments.id, appointmentId))
        .for('update');

      if (!row || row.status !== 'scheduled' || !row.notifyClient) {
        return { sent: false, reason: 'no longer scheduled' };
      }

      if (row.startsAt.toISOString() !== startsAt) {
        return { sent: false, reason: 'moved' };
      }

      const result = await this.clients.notifyInTx(tx, row, 'reminder');

      return { ...result, sent: result.queued };
    });
  }
}
