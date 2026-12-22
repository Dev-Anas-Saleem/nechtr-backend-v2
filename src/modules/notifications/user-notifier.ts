import { Injectable } from '@nestjs/common';
import { and, eq, inArray } from 'drizzle-orm';

import { newId } from '../../common/ids.js';
import { DatabaseService } from '../../database/database.service.js';
import { companyMemberships, deviceTokens, notifications } from '../../database/schema/index.js';
import type { JobContext } from '../jobs/job-handler.js';
import { PushSender, type PushMessage } from './push-sender.js';

export interface UserNotification extends PushMessage {
  companyId: string;
  userId: string;
  /** The job writing it. Unique, so a retried job never writes a second notification. */
  jobId: string;
  type: string;
}

/**
 * Worker side: writes one in-app notification for a user and pushes it to their devices. Safe to
 * call again from a retried job: the notification is unique per job and is pushed once. Someone who has left the company hears nothing
 * more about its work.
 */
@Injectable()
export class UserNotifier {
  constructor(
    private readonly db: DatabaseService,
    private readonly push: PushSender,
  ) {}

  async notify(
    ctx: Pick<JobContext, 'tenant'>,
    message: UserNotification,
  ): Promise<{ notificationId: string | null; pushed: number; removedDevices: number }> {
    const notification = await ctx.tenant(async (tx) => {
      const [member] = await tx
        .select({ id: companyMemberships.id })
        .from(companyMemberships)
        .where(
          and(
            eq(companyMemberships.companyId, message.companyId),
            eq(companyMemberships.userId, message.userId),
            eq(companyMemberships.status, 'active'),
          ),
        );

      if (!member) {
        return null;
      }

      await tx
        .insert(notifications)
        .values({
          id: newId(),
          companyId: message.companyId,
          userId: message.userId,
          jobId: message.jobId,
          type: message.type,
          title: message.title,
          body: message.body,
          data: message.data,
        })
        .onConflictDoNothing({ target: notifications.jobId });

      const [row] = await tx
        .select()
        .from(notifications)
        .where(eq(notifications.jobId, message.jobId));

      return row!;
    });

    if (!notification) {
      return { notificationId: null, pushed: 0, removedDevices: 0 };
    }

    if (notification.pushedAt) {
      return { notificationId: notification.id, pushed: 0, removedDevices: 0 };
    }

    // A user's devices are not company data; reading them for the push is deliberate system work.
    const devices = await this.db.system((tx) =>
      tx.select().from(deviceTokens).where(eq(deviceTokens.userId, message.userId)),
    );
    const result = await this.push.send(
      devices.map((device) => device.token),
      {
        title: message.title,
        body: message.body,
        data: { ...message.data, notificationId: notification.id },
      },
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
