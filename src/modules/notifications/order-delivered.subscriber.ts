import { Injectable } from '@nestjs/common';

import {
  OnDomainEvent,
  type DomainEvent,
  type DomainEventSubscriber,
} from '../jobs/events/domain-events.js';
import type { JobContext } from '../jobs/job-handler.js';
import { UserNotifier } from './user-notifier.js';

/** Tells whoever placed a supplier order that everything on it has arrived. */
@Injectable()
@OnDomainEvent(['order.delivered'])
export class OrderDeliveredNotifier implements DomainEventSubscriber<'order.delivered'> {
  constructor(private readonly notifier: UserNotifier) {}

  async handle(
    event: DomainEvent<'order.delivered'>,
    ctx: JobContext,
  ): Promise<Record<string, unknown>> {
    // Whoever received the last line already knows.
    if (!event.data.sentBy || event.data.sentBy === event.actorUserId) {
      return { notified: false, reason: event.data.sentBy ? 'received by them' : 'no sender' };
    }

    const result = await this.notifier.notify(ctx, {
      companyId: event.companyId,
      userId: event.data.sentBy,
      jobId: ctx.job.id,
      type: 'order.delivered',
      title: `Order ${event.data.number} from ${event.data.supplierName} has arrived`,
      body: 'Everything on the order is in. The install can go ahead.',
      data: { orderId: event.data.orderId, projectId: event.projectId ?? '' },
    });

    return { ...result };
  }
}
