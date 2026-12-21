import { Module } from '@nestjs/common';

import { AuditModule } from '../audit/audit.module.js';
import { CompaniesModule } from '../companies/companies.module.js';
import { StripeModule } from '../stripe/stripe.module.js';
import { BillingController } from './billing.controller.js';
import { EntitlementsService } from './entitlements.service.js';
import { PlansService } from './plans.service.js';
import { SubscriptionsService } from './subscriptions.service.js';

/**
 * What contractors pay Nechtr (Stripe Billing): plans, the free trial, subscriptions and the
 * monthly limits on AI work. Other modules check limits through EntitlementsService.
 */
@Module({
  imports: [AuditModule, CompaniesModule, StripeModule],
  controllers: [BillingController],
  providers: [PlansService, SubscriptionsService, EntitlementsService],
  exports: [PlansService, SubscriptionsService, EntitlementsService],
})
export class BillingModule {}
