import { Injectable } from '@nestjs/common';

import {
  OnDomainEvent,
  type DomainEvent,
  type DomainEventSubscriber,
} from '../jobs/events/domain-events.js';
import type { JobContext } from '../jobs/job-handler.js';
import { UserNotifier } from './user-notifier.js';

/** Tells whoever sent a team invite that it was accepted. */
@Injectable()
@OnDomainEvent(['member.joined'])
export class MemberJoinedNotifier implements DomainEventSubscriber<'member.joined'> {
  constructor(private readonly notifier: UserNotifier) {}

  async handle(
    event: DomainEvent<'member.joined'>,
    ctx: JobContext,
  ): Promise<Record<string, unknown>> {
    if (!event.data.invitedBy) {
      return { notified: false, reason: 'no inviter' };
    }

    const result = await this.notifier.notify(ctx, {
      companyId: event.companyId,
      userId: event.data.invitedBy,
      jobId: ctx.job.id,
      type: event.type,
      title: `${event.data.name} joined your team`,
      body: `They accepted your invite. Role: ${event.data.role}.`,
      data: { userId: event.data.userId },
    });

    return { ...result };
  }
}
