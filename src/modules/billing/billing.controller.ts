import { Body, Controller, Get, HttpCode, HttpStatus, Post } from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
} from '@nestjs/swagger';

import { RequirePermissions } from '../authz/decorators.js';
import { PlanDto, StartCheckoutDto, StripeRedirectDto, SubscriptionDto } from './billing.dto.js';
import { PlansService } from './plans.service.js';
import { SubscriptionsService } from './subscriptions.service.js';

/** The company's Nechtr subscription: plans, trial, usage, paying through Stripe. */
@ApiTags('billing')
@Controller({ path: 'billing', version: '1' })
export class BillingController {
  constructor(
    private readonly plans: PlansService,
    private readonly subscriptions: SubscriptionsService,
  ) {}

  @Get('plans')
  @RequirePermissions('company.read')
  @ApiOperation({ summary: 'The plans a company can choose' })
  @ApiOkResponse({ type: [PlanDto] })
  listPlans(): Promise<PlanDto[]> {
    return this.plans.listActive();
  }

  @Get('subscription')
  @RequirePermissions('company.read')
  @ApiOperation({
    summary: "The company's plan, trial or subscription status, and this month's usage",
    description: 'The first call starts the free trial.',
  })
  @ApiOkResponse({ type: SubscriptionDto })
  getSubscription(): Promise<SubscriptionDto> {
    return this.subscriptions.getCurrent();
  }

  @Post('subscription/checkout')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('company.billing.manage')
  @ApiOperation({
    summary: 'Subscribe to a plan: returns a Stripe Checkout page to send the owner to',
    description:
      'Days left of the trial carry over. The subscription becomes active when Stripe tells Nechtr (webhook), usually seconds after paying.',
  })
  @ApiOkResponse({ type: StripeRedirectDto })
  @ApiConflictResponse({ description: 'plan_not_purchasable, already_subscribed' })
  @ApiServiceUnavailableResponse({ description: 'payments_not_configured' })
  startCheckout(@Body() body: StartCheckoutDto): Promise<StripeRedirectDto> {
    return this.subscriptions.startCheckout(body.planCode);
  }

  @Post('subscription/portal')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('company.billing.manage')
  @ApiOperation({
    summary: "Stripe's billing portal: change card or plan, cancel, download Nechtr invoices",
  })
  @ApiOkResponse({ type: StripeRedirectDto })
  @ApiConflictResponse({ description: 'no_billing_account' })
  openPortal(): Promise<StripeRedirectDto> {
    return this.subscriptions.openPortal();
  }
}
