import { Injectable } from '@nestjs/common';
import { and, asc, eq } from 'drizzle-orm';

import { companyMemberships } from '../../database/schema/index.js';
import {
  OnDomainEvent,
  type DomainEvent,
  type DomainEventSubscriber,
} from '../jobs/events/domain-events.js';
import type { JobContext } from '../jobs/job-handler.js';
import { UserNotifier } from './user-notifier.js';

type ControllerEvent = 'controller.offline' | 'controller.online';

/**
 * Tells the office when a client's smart controller stops answering (the lights may not come
 * on tonight, a reason to call or book a repair) and when it is back. Goes to whoever linked it,
 * else the company's first owner.
 */
@Injectable()
@OnDomainEvent(['controller.offline', 'controller.online'])
export class ControllerStatusNotifier implements DomainEventSubscriber<ControllerEvent> {
  constructor(private readonly notifier: UserNotifier) {}

  async handle(
    event: DomainEvent<ControllerEvent>,
    ctx: JobContext,
  ): Promise<Record<string, unknown>> {
    const { data } = event;
    const userId = data.linkedBy ?? (await this.firstOwner(ctx, event.companyId));

    if (!userId) {
      return { notified: false, reason: 'no one to tell' };
    }

    const who = data.clientName ?? 'a client';
    const result = await this.notifier.notify(ctx, {
      companyId: event.companyId,
      userId,
      jobId: ctx.job.id,
      type: event.type,
      ...(event.type === 'controller.offline'
        ? {
            title: `Controller offline: ${who}`,
            body: `${data.name} stopped answering. Its schedules keep running if it has power; check its Wi-Fi and power, or book a repair visit.`,
          }
        : {
            title: `Controller back online: ${who}`,
            body: `${data.name} answers again.`,
          }),
      data: {
        controllerId: data.controllerId,
        propertyId: data.propertyId,
        projectId: event.projectId ?? '',
      },
    });

    return { ...result };
  }

  private async firstOwner(ctx: JobContext, companyId: string): Promise<string | null> {
    const [owner] = await ctx.tenant((tx) =>
      tx
        .select({ userId: companyMemberships.userId })
        .from(companyMemberships)
        .where(
          and(
            eq(companyMemberships.companyId, companyId),
            eq(companyMemberships.role, 'owner'),
            eq(companyMemberships.status, 'active'),
          ),
        )
        .orderBy(asc(companyMemberships.createdAt))
        .limit(1),
    );

    return owner?.userId ?? null;
  }
}
