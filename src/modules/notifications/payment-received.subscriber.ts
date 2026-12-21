import { Injectable } from '@nestjs/common';

import {
  OnDomainEvent,
  type DomainEvent,
  type DomainEventSubscriber,
} from '../jobs/events/domain-events.js';
import type { JobContext } from '../jobs/job-handler.js';
import { UserNotifier } from './user-notifier.js';

/**
 * Tells whoever issued an invoice when the client pays it online. Payments the office records by
 * hand are not announced: the person recording it already knows.
 */
@Injectable()
@OnDomainEvent(['payment.received'])
export class PaymentReceivedNotifier implements DomainEventSubscriber<'payment.received'> {
  constructor(private readonly notifier: UserNotifier) {}

  async handle(
    event: DomainEvent<'payment.received'>,
    ctx: JobContext,
  ): Promise<Record<string, unknown>> {
    if (!event.data.online || !event.data.issuedBy) {
      return { notified: false, reason: event.data.online ? 'no issuer' : 'recorded by hand' };
    }

    const who = event.data.customerName ?? 'Your client';
    const amount = new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: event.data.currency,
    }).format(event.data.amountCents / 100);
    const result = await this.notifier.notify(ctx, {
      companyId: event.companyId,
      userId: event.data.issuedBy,
      jobId: ctx.job.id,
      type: 'payment.received',
      title: `${who} paid ${amount}`,
      body: `Payment received on invoice ${event.data.number}.`,
      data: {
        invoiceId: event.data.invoiceId,
        paymentId: event.data.paymentId,
        projectId: event.projectId ?? '',
      },
    });

    return { ...result };
  }
}
