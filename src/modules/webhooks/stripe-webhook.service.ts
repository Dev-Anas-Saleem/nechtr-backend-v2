import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { and, eq, isNotNull } from 'drizzle-orm';

import { AppError } from '../../common/errors/app-error.js';
import { RequestContext } from '../../common/request-context.js';
import { APP_ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.js';
import { DatabaseService } from '../../database/database.service.js';
import { companyClosures, stripeEvents } from '../../database/schema/index.js';
import { SubscriptionsService } from '../billing/subscriptions.service.js';
import { JobsService } from '../jobs/jobs.service.js';
import { PaymentAccountsService } from '../payments/payment-accounts.service.js';
import { verifyStripeWebhook, type StripeEventEnvelope } from '../stripe/stripe-webhook.js';
import { customerIdOf, HANDLED_STRIPE_EVENTS, metadataCompanyId } from './stripe-events.js';

export interface WebhookReceipt {
  received: true;
  /** False for event types Nechtr doesn't act on, or that concern no company it knows. */
  handled: boolean;
  /** True when this event was already received (Stripe retries until it gets a 2xx). */
  duplicate?: boolean;
}

/**
 * Takes in Stripe webhooks: checks the signature, works out which company the event concerns,
 * stores it once (Stripe may send an event more than once) and queues a `stripe.event` job that
 * applies it. Answering fast and doing the work in the worker keeps Stripe from timing out, and
 * a failure is retried by the job instead of by Stripe.
 */
@Injectable()
export class StripeWebhookService {
  private readonly logger = new Logger(StripeWebhookService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly context: RequestContext,
    private readonly jobs: JobsService,
    private readonly subscriptions: SubscriptionsService,
    private readonly accounts: PaymentAccountsService,
    @Inject(APP_ENV) private readonly env: Env,
  ) {}

  async receive(
    rawBody: Buffer | undefined,
    signature: string | undefined,
  ): Promise<WebhookReceipt> {
    const secrets = [this.env.STRIPE_WEBHOOK_SECRET, this.env.STRIPE_CONNECT_WEBHOOK_SECRET].filter(
      (secret): secret is string => Boolean(secret),
    );

    if (secrets.length === 0) {
      throw new AppError(
        HttpStatus.SERVICE_UNAVAILABLE,
        'webhooks_not_configured',
        'Stripe webhooks are not set up on this server',
      );
    }

    if (!rawBody || !signature) {
      throw AppError.badRequest('invalid_signature', 'Missing body or Stripe-Signature header');
    }

    const event = verifyStripeWebhook(rawBody, signature, secrets);

    if (!event) {
      throw AppError.badRequest('invalid_signature', 'The Stripe signature does not match');
    }

    if (!HANDLED_STRIPE_EVENTS.has(event.type)) {
      return { received: true, handled: false };
    }

    const companyId = await this.liveCompany(await this.companyOf(event));

    if (!companyId) {
      this.logger.warn(
        { eventId: event.id, type: event.type },
        'Stripe event for no known company',
      );

      return { received: true, handled: false };
    }

    this.context.setTenant({ companyId, role: null });

    const duplicate = await this.db.tenant(async (tx) => {
      const [stored] = await tx
        .insert(stripeEvents)
        .values({
          id: event.id,
          companyId,
          type: event.type,
          account: event.account,
          livemode: event.livemode,
          stripeCreatedAt: new Date(event.created * 1000),
          payload: event.raw,
        })
        .onConflictDoNothing()
        .returning();

      if (!stored) {
        return true;
      }

      const job = await this.jobs.enqueue(tx, {
        type: 'stripe.event',
        payload: { eventId: event.id },
      });

      await tx.update(stripeEvents).set({ jobId: job.id }).where(eq(stripeEvents.id, event.id));

      return false;
    });

    return { received: true, handled: true, duplicate };
  }

  /** Null once the company's data has been erased: nothing about it may be stored again. */
  private async liveCompany(companyId: string | null): Promise<string | null> {
    if (!companyId) {
      return null;
    }

    const [erased] = await this.db.system((tx) =>
      tx
        .select({ companyId: companyClosures.companyId })
        .from(companyClosures)
        .where(and(eq(companyClosures.companyId, companyId), isNotNull(companyClosures.erasedAt))),
    );

    return erased ? null : companyId;
  }

  /**
   * Which company an event is about: the connected account it happened on, else the company id
   * Nechtr put in the object's metadata, else the owner of its Stripe customer.
   */
  private async companyOf(event: StripeEventEnvelope): Promise<string | null> {
    if (event.account) {
      return this.accounts.findCompanyByAccount(event.account);
    }

    const fromMetadata = metadataCompanyId(event.object);

    if (fromMetadata) {
      return fromMetadata;
    }

    const customerId = customerIdOf(event.object);

    return customerId ? this.subscriptions.findCompanyByCustomer(customerId) : null;
  }
}
