import { Injectable } from '@nestjs/common';
import { and, count, desc, eq, isNull, lt, or, type SQL } from 'drizzle-orm';

import { AppError } from '../../common/errors/app-error.js';
import { decodeCursor, toPage } from '../../common/http/cursor.js';
import { newId } from '../../common/ids.js';
import { RequestContext } from '../../common/request-context.js';
import { DatabaseService } from '../../database/database.service.js';
import { deviceTokens, notifications } from '../../database/schema/index.js';
import type {
  DeviceDto,
  NotificationDto,
  NotificationPageDto,
  NotificationQueryDto,
  RegisterDeviceDto,
} from './notifications.dto.js';

type NotificationRow = typeof notifications.$inferSelect;

/** The caller's notifications in the current company, and their devices for push. */
@Injectable()
export class NotificationsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly context: RequestContext,
  ) {}

  async list(query: NotificationQueryDto): Promise<NotificationPageDto> {
    const { companyId } = this.context.requireTenant();
    const { userId } = this.context.requireActor();
    const mine = and(eq(notifications.companyId, companyId), eq(notifications.userId, userId))!;
    const filters: SQL[] = [mine];

    if (query.unreadOnly) {
      filters.push(isNull(notifications.readAt));
    }

    if (query.cursor) {
      const { at, id } = decodeCursor(query.cursor);

      filters.push(
        or(
          lt(notifications.createdAt, at),
          and(eq(notifications.createdAt, at), lt(notifications.id, id)),
        )!,
      );
    }

    const { rows, unread } = await this.db.tenant(async (tx) => ({
      rows: await tx
        .select()
        .from(notifications)
        .where(and(...filters))
        .orderBy(desc(notifications.createdAt), desc(notifications.id))
        .limit(query.limit + 1),
      unread: await tx
        .select({ value: count() })
        .from(notifications)
        .where(and(mine, isNull(notifications.readAt))),
    }));
    const page = toPage(rows, query.limit, (row) => ({ at: row.createdAt, id: row.id }));

    return {
      items: page.items.map(toDto),
      nextCursor: page.nextCursor,
      unreadCount: unread[0]?.value ?? 0,
    };
  }

  async markRead(id: string): Promise<void> {
    const { userId } = this.context.requireActor();
    const updated = await this.db.tenant((tx) =>
      tx
        .update(notifications)
        .set({ readAt: new Date() })
        .where(
          and(
            eq(notifications.id, id),
            eq(notifications.userId, userId),
            isNull(notifications.readAt),
          ),
        )
        .returning({ id: notifications.id }),
    );

    if (updated.length === 0) {
      const [exists] = await this.db.tenant((tx) =>
        tx
          .select({ id: notifications.id })
          .from(notifications)
          .where(and(eq(notifications.id, id), eq(notifications.userId, userId))),
      );

      if (!exists) {
        throw AppError.notFound('notification');
      }
    }
  }

  async markAllRead(): Promise<void> {
    const { companyId } = this.context.requireTenant();
    const { userId } = this.context.requireActor();

    await this.db.tenant((tx) =>
      tx
        .update(notifications)
        .set({ readAt: new Date() })
        .where(
          and(
            eq(notifications.companyId, companyId),
            eq(notifications.userId, userId),
            isNull(notifications.readAt),
          ),
        ),
    );
  }

  /**
   * Registers this device for push. Uses the system role on purpose: when someone else signs in on
   * the same phone, the token moves to them, and the previous owner's row is not theirs to see.
   */
  async registerDevice(input: RegisterDeviceDto): Promise<DeviceDto> {
    const { userId } = this.context.requireActor();
    const [row] = await this.db.system((tx) =>
      tx
        .insert(deviceTokens)
        .values({ id: newId(), userId, token: input.token, platform: input.platform })
        .onConflictDoUpdate({
          target: deviceTokens.token,
          set: { userId, platform: input.platform, lastSeenAt: new Date() },
        })
        .returning(),
    );

    return { id: row!.id, platform: row!.platform, lastSeenAt: row!.lastSeenAt };
  }

  /** On sign-out. RLS limits it to the caller's own devices. */
  async unregisterDevice(id: string): Promise<void> {
    await this.db.tenant((tx) => tx.delete(deviceTokens).where(eq(deviceTokens.id, id)));
  }
}

function toDto(row: NotificationRow): NotificationDto {
  return {
    id: row.id,
    type: row.type,
    title: row.title,
    body: row.body,
    data: row.data,
    readAt: row.readAt,
    createdAt: row.createdAt,
  };
}
