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

/**
 * Tells the lead's owner the moment a website form sends a new lead (a fast call back wins the
 * job). Without an owner, the company's first owner hears about it. Leads typed in by the team
 * need no notification.
 */
@Injectable()
@OnDomainEvent(['lead.created'])
export class LeadArrivedNotifier implements DomainEventSubscriber<'lead.created'> {
  constructor(private readonly notifier: UserNotifier) {}

  async handle(
    event: DomainEvent<'lead.created'>,
    ctx: JobContext,
  ): Promise<Record<string, unknown>> {
    if (!event.data.viaForm) {
      return { notified: false, reason: 'entered by the team' };
    }

    const userId = event.data.ownerId ?? (await this.firstOwner(ctx, event.companyId));

    if (!userId) {
      return { notified: false, reason: 'no owner' };
    }

    const result = await this.notifier.notify(ctx, {
      companyId: event.companyId,
      userId,
      jobId: ctx.job.id,
      type: event.type,
      title: `New lead: ${event.data.name}`,
      body: event.data.sourceName
        ? `From ${event.data.sourceName}. Call them back while it's fresh.`
        : "Call them back while it's fresh.",
      data: { leadId: event.data.leadId },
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
