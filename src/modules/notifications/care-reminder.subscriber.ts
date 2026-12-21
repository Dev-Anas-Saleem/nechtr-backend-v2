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

type CareEvent =
  | 'service_visit.due'
  | 'service_agreement.renewal_due'
  | 'service_agreement.renewed'
  | 'service_agreement.ended'
  | 'warranty.ending';

/**
 * Tells the office what client care needs doing: a maintenance visit to book, a renewal coming
 * up or done, a plan that ended, warranties ending at a property without a plan (a chance to sell
 * one). Goes to whoever sold the plan, else the company's first owner. A plan cancelled by
 * someone needs no notice to themselves.
 */
@Injectable()
@OnDomainEvent([
  'service_visit.due',
  'service_agreement.renewal_due',
  'service_agreement.renewed',
  'service_agreement.ended',
  'warranty.ending',
])
export class CareReminderNotifier implements DomainEventSubscriber<CareEvent> {
  constructor(private readonly notifier: UserNotifier) {}

  async handle(event: DomainEvent<CareEvent>, ctx: JobContext): Promise<Record<string, unknown>> {
    const soldBy = 'soldBy' in event.data ? event.data.soldBy : null;
    const userId = soldBy ?? (await this.firstOwner(ctx, event.companyId));

    if (!userId) {
      return { notified: false, reason: 'no one to tell' };
    }

    if (event.actorUserId === userId) {
      return { notified: false, reason: 'they did it' };
    }

    const message = compose(event);
    const result = await this.notifier.notify(ctx, {
      companyId: event.companyId,
      userId,
      jobId: ctx.job.id,
      type: event.type,
      ...message,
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

function compose(event: DomainEvent<CareEvent>): {
  title: string;
  body: string;
  data: Record<string, string>;
} {
  const projectId = event.projectId ?? '';

  switch (event.type) {
    case 'service_visit.due': {
      const data = (event as DomainEvent<'service_visit.due'>).data;

      return {
        title: `Maintenance visit due: ${data.clientName ?? 'a client'}`,
        body: `Due by ${data.dueOn}. Book it with the client.`,
        data: { visitId: data.visitId, agreementId: data.agreementId, projectId },
      };
    }

    case 'service_agreement.renewal_due': {
      const data = (event as DomainEvent<'service_agreement.renewal_due'>).data;

      return {
        title: `${data.planName} ends ${data.termEndsOn}: ${data.clientName ?? 'a client'}`,
        body: data.autoRenew
          ? 'It renews by itself and the invoice for the next term is drafted then.'
          : 'It does not renew. Talk to the client about another year.',
        data: { agreementId: data.agreementId, projectId },
      };
    }

    case 'service_agreement.renewed': {
      const data = (event as DomainEvent<'service_agreement.renewed'>).data;

      return {
        title: `${data.planName} renewed: ${data.clientName ?? 'a client'}`,
        body: `Term ${data.term} runs to ${data.termEndsOn}. Review and send the draft invoice.`,
        data: { agreementId: data.agreementId, invoiceId: data.invoiceId ?? '', projectId },
      };
    }

    case 'service_agreement.ended': {
      const data = (event as DomainEvent<'service_agreement.ended'>).data;

      return {
        title: `${data.planName} ${data.status}: ${data.clientName ?? 'a client'}`,
        body: data.reason ?? 'The service plan has ended.',
        data: { agreementId: data.agreementId, projectId },
      };
    }

    default: {
      const data = (event as DomainEvent<'warranty.ending'>).data;

      return {
        title: `Warranties ending ${data.endsOn}: ${data.clientName ?? 'a client'}`,
        body: `${data.assets} ${data.assets === 1 ? 'item' : 'items'} at a property without a service plan. A good time to offer one.`,
        data: { propertyId: data.propertyId },
      };
    }
  }
}
