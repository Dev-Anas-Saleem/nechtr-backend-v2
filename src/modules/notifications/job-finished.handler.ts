import { Injectable } from '@nestjs/common';
import { eq, inArray } from 'drizzle-orm';

import { newId } from '../../common/ids.js';
import { DatabaseService } from '../../database/database.service.js';
import { deviceTokens, jobs, notifications } from '../../database/schema/index.js';
import type { JobFinishedPayload } from '../jobs/job-follow-ups.js';
import { JobHandlerFor, type JobContext, type JobHandler } from '../jobs/job-handler.js';
import { PushSender, type PushMessage } from './push-sender.js';

type FinishedJobRow = typeof jobs.$inferSelect;

/**
 * Tells the user who started a job how it ended (feature 9): one in-app notification and a push
 * to each of their devices. Retries never duplicate the notification (unique on job_id) and do not
 * push again once a push went out.
 */
@Injectable()
@JobHandlerFor('notify.job_finished')
export class JobFinishedHandler implements JobHandler<JobFinishedPayload> {
  constructor(
    private readonly db: DatabaseService,
    private readonly push: PushSender,
  ) {}

  async handle(ctx: JobContext<JobFinishedPayload>): Promise<Record<string, unknown>> {
    const [finished] = await ctx.tenant((tx) =>
      tx.select().from(jobs).where(eq(jobs.id, ctx.job.payload.jobId)),
    );

    if (!finished?.requestedBy) {
      return { notified: false, reason: 'no requester' };
    }

    const message = describe(finished);

    if (!message) {
      return { notified: false, reason: 'no message for this job type' };
    }

    const userId = finished.requestedBy;
    const notification = await ctx.tenant(async (tx) => {
      await tx
        .insert(notifications)
        .values({
          id: newId(),
          companyId: finished.companyId,
          userId,
          jobId: finished.id,
          type: message.type,
          title: message.title,
          body: message.body,
          data: message.data,
        })
        .onConflictDoNothing({ target: notifications.jobId });

      const [row] = await tx
        .select()
        .from(notifications)
        .where(eq(notifications.jobId, finished.id));

      return row!;
    });

    if (notification.pushedAt) {
      return { notificationId: notification.id, pushed: 0 };
    }

    // A user's devices are not company data; reading them for the push is deliberate system work.
    const devices = await this.db.system((tx) =>
      tx.select().from(deviceTokens).where(eq(deviceTokens.userId, userId)),
    );
    const result = await this.push.send(
      devices.map((device) => device.token),
      { ...message, data: { ...message.data, notificationId: notification.id } },
    );

    if (result.invalidTokens.length > 0) {
      await this.db.system((tx) =>
        tx.delete(deviceTokens).where(inArray(deviceTokens.token, result.invalidTokens)),
      );
    }

    await ctx.tenant((tx) =>
      tx
        .update(notifications)
        .set({ pushedAt: new Date() })
        .where(eq(notifications.id, notification.id)),
    );

    return {
      notificationId: notification.id,
      pushed: result.delivered,
      removedDevices: result.invalidTokens.length,
    };
  }
}

interface Message extends PushMessage {
  type: string;
}

/** The words for each kind of finished job. Add a case when a new job type sets notifyOnFinish. */
export function describe(job: FinishedJobRow): Message | null {
  const payload = job.payload as Record<string, string>;

  switch (job.type) {
    case 'render.generate': {
      const data = {
        projectId: payload.projectId ?? '',
        sceneId: payload.sceneId ?? '',
        renderId: payload.renderId ?? '',
      };

      return job.status === 'succeeded'
        ? {
            type: 'render.succeeded',
            title: 'Your night render is ready',
            body: 'Tap to see the design lit up.',
            data,
          }
        : {
            type: 'render.failed',
            title: 'Your night render did not finish',
            body: 'Something went wrong while rendering. Try again from the scene.',
            data,
          };
    }

    default:
      return null;
  }
}
