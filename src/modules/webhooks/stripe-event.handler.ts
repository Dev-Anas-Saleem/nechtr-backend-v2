import { Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';

import type { Tx } from '../../database/database.service.js';
import { stripeEvents } from '../../database/schema/index.js';
import {
  SubscriptionsService,
  type StripeSubscriptionObject,
} from '../billing/subscriptions.service.js';
import {
  JobHandlerFor,
  PermanentJobError,
  type JobContext,
  type JobHandler,
} from '../jobs/job-handler.js';
import {
  InvoicesService,
  type StripeChargeObject,
  type StripeCheckoutSessionObject,
} from '../payments/invoices.service.js';
import {
  PaymentAccountsService,
  type StripeAccountObject,
} from '../payments/payment-accounts.service.js';
import type { StripeEventPayload } from './stripe-events.js';

type StoredEvent = typeof stripeEvents.$inferSelect;

/**
 * Applies one stored Stripe event in its company's transaction, then marks it processed. Each
 * apply is safe to run twice, so a retried job or a crash before `processed_at` does no harm.
 */
@Injectable()
@JobHandlerFor('stripe.event')
export class StripeEventHandler implements JobHandler<StripeEventPayload> {
  constructor(
    private readonly subscriptions: SubscriptionsService,
    private readonly accounts: PaymentAccountsService,
    private readonly invoices: InvoicesService,
  ) {}

  async handle(ctx: JobContext<StripeEventPayload>): Promise<Record<string, unknown>> {
    const { eventId } = ctx.job.payload;

    return ctx.tenant(async (tx) => {
      const [event] = await tx.select().from(stripeEvents).where(eq(stripeEvents.id, eventId));

      if (!event) {
        throw new PermanentJobError('stripe_event_not_found', `Stripe event ${eventId} is gone`);
      }

      if (event.processedAt) {
        return { eventId, alreadyProcessed: true };
      }

      const result = await this.apply(tx, event);

      await tx
        .update(stripeEvents)
        .set({ processedAt: new Date() })
        .where(eq(stripeEvents.id, eventId));

      return { eventId, type: event.type, ...result };
    });
  }

  private async apply(tx: Tx, event: StoredEvent): Promise<Record<string, unknown>> {
    const object = (event.payload.data as { object: Record<string, unknown> }).object;

    switch (event.type) {
      case 'customer.subscription.created':
      case 'customer.subscription.updated':
      case 'customer.subscription.deleted':
        return this.subscriptions.applyStripeSubscriptionInTx(
          tx,
          object as unknown as StripeSubscriptionObject,
          event.stripeCreatedAt,
        );
      case 'account.updated':
        return this.accounts.applyStripeAccountInTx(
          tx,
          object as unknown as StripeAccountObject,
          event.stripeCreatedAt,
        );
      case 'checkout.session.completed':
        return this.invoices.applyCheckoutInTx(tx, session(object), 'completed');
      case 'checkout.session.async_payment_succeeded':
        return this.invoices.applyCheckoutInTx(tx, session(object), 'async_succeeded');
      case 'checkout.session.async_payment_failed':
        return this.invoices.applyCheckoutInTx(tx, session(object), 'async_failed');
      case 'charge.refunded':
        return this.invoices.applyRefundInTx(tx, object as unknown as StripeChargeObject);
      default:
        return { ignored: true };
    }
  }
}

function session(object: Record<string, unknown>): StripeCheckoutSessionObject {
  return object as unknown as StripeCheckoutSessionObject;
}
