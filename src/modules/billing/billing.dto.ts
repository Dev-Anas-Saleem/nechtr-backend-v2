import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Matches } from 'class-validator';

import {
  SUBSCRIPTION_STATUSES,
  USAGE_METRICS,
  type SubscriptionStatus,
  type UsageMetric,
} from '../../database/schema/index.js';

export class PlanLimitsDto {
  @ApiProperty({
    nullable: true,
    type: Number,
    description: 'Active team members; null = no limit',
  })
  seats: number | null;

  @ApiProperty({ nullable: true, type: Number })
  rendersPerMonth: number | null;

  @ApiProperty({ nullable: true, type: Number })
  videosPerMonth: number | null;
}

export class PlanDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ example: 'pro' })
  code: string;

  @ApiProperty({ example: 'Pro' })
  name: string;

  @ApiProperty({ nullable: true, type: String })
  description: string | null;

  @ApiProperty({ example: 24900 })
  monthlyPriceCents: number;

  @ApiProperty({ example: 'USD' })
  currency: string;

  @ApiProperty({ type: PlanLimitsDto })
  limits: PlanLimitsDto;

  @ApiProperty({ description: 'Can be subscribed to online (its Stripe price is set up)' })
  purchasable: boolean;
}

export class UsageDto {
  @ApiProperty({ enum: USAGE_METRICS })
  metric: UsageMetric;

  @ApiProperty({ description: 'Used this month (UTC calendar month)' })
  used: number;

  @ApiProperty({ nullable: true, type: Number, description: 'null = no limit' })
  limit: number | null;
}

export class SeatsDto {
  @ApiProperty()
  used: number;

  @ApiProperty({ nullable: true, type: Number })
  limit: number | null;
}

export class SubscriptionDto {
  @ApiProperty({ type: PlanDto })
  plan: PlanDto;

  @ApiProperty({ enum: SUBSCRIPTION_STATUSES })
  status: SubscriptionStatus;

  @ApiProperty({
    description:
      'Whether AI work (renders, videos) can be requested now. False once a trial or subscription has ended.',
  })
  active: boolean;

  @ApiProperty({ nullable: true, type: Date })
  trialEndsAt: Date | null;

  @ApiProperty({ nullable: true, type: Date, description: 'When the paid period renews' })
  currentPeriodEnd: Date | null;

  @ApiProperty({ description: 'Ends at the period end instead of renewing' })
  cancelAtPeriodEnd: boolean;

  @ApiProperty({ nullable: true, type: Date })
  compedUntil: Date | null;

  @ApiProperty({ description: 'Has a Stripe customer, so the billing portal can be opened' })
  hasBillingAccount: boolean;

  @ApiProperty({ example: '2026-12' })
  period: string;

  @ApiProperty({ type: [UsageDto] })
  usage: UsageDto[];

  @ApiProperty({ type: SeatsDto })
  seats: SeatsDto;
}

export class StartCheckoutDto {
  @ApiProperty({ example: 'pro' })
  @Matches(/^[a-z][a-z0-9_]{1,39}$/, { message: 'planCode must be a plan code like "pro"' })
  planCode: string;
}

export class StripeRedirectDto {
  @ApiProperty({ description: 'Send the person here (a Stripe-hosted page)' })
  url: string;

  @ApiPropertyOptional({ description: 'The Stripe checkout session, when there is one' })
  sessionId?: string;
}
