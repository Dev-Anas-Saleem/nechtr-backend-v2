import { Injectable } from '@nestjs/common';

import {
  OnDomainEvent,
  type DomainEvent,
  type DomainEventSubscriber,
} from '../jobs/events/domain-events.js';
import type { JobContext } from '../jobs/job-handler.js';
import { UserNotifier } from './user-notifier.js';

/**
 * Tells the person who sent a link the moment the homeowner first opens it: a good time to call.
 */
@Injectable()
@OnDomainEvent(['client_link.viewed'])
export class ClientViewedNotifier implements DomainEventSubscriber<'client_link.viewed'> {
  constructor(private readonly notifier: UserNotifier) {}

  async handle(
    event: DomainEvent<'client_link.viewed'>,
    ctx: JobContext,
  ): Promise<Record<string, unknown>> {
    if (!event.data.sentBy) {
      return { notified: false, reason: 'no sender' };
    }

    const who = event.data.customerName ?? 'Your client';
    const result = await this.notifier.notify(ctx, {
      companyId: event.companyId,
      userId: event.data.sentBy,
      jobId: ctx.job.id,
      type: 'client_link.viewed',
      title: `${who} opened your link`,
      body: `${who} is looking at "${event.data.title}" now.`,
      data: {
        linkId: event.data.linkId,
        documentId: event.data.documentId ?? '',
        projectId: event.projectId ?? '',
      },
    });

    return { ...result };
  }
}
