import { Module } from '@nestjs/common';

import { BillingModule } from '../billing/billing.module.js';
import { JobsModule } from '../jobs/jobs.module.js';
import { PaymentsModule } from '../payments/payments.module.js';
import { StripeEventHandler } from './stripe-event.handler.js';
import { StripeWebhookController } from './stripe-webhook.controller.js';
import { StripeWebhookService } from './stripe-webhook.service.js';

/** Stripe webhooks in: verified, stored once, applied by the worker. */
@Module({
  imports: [JobsModule, BillingModule, PaymentsModule],
  controllers: [StripeWebhookController],
  providers: [StripeWebhookService],
})
export class WebhooksModule {}

/** Worker side: the stripe.event job handler. */
@Module({
  imports: [BillingModule, PaymentsModule],
  providers: [StripeEventHandler],
})
export class WebhooksWorkerModule {}
