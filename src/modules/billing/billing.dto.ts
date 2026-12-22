import { ApiProperty, ApiPropertyOptional, OmitType, PartialType } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';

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
  @ApiProperty({ description: 'Active members' })
  used: number;

  @ApiProperty({ description: 'Open invites. Each holds a seat until it is answered or expires.' })
  invited: number;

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

export class PlanLimitsInputDto {
  @ApiProperty({ nullable: true, type: Number, minimum: 1 })
  @ValidateIf((_object, value) => value !== null)
  @IsInt()
  @Min(1)
  @Max(100_000)
  seats: number | null;

  @ApiProperty({ nullable: true, type: Number, minimum: 0 })
  @ValidateIf((_object, value) => value !== null)
  @IsInt()
  @Min(0)
  @Max(1_000_000)
  rendersPerMonth: number | null;

  @ApiProperty({ nullable: true, type: Number, minimum: 0 })
  @ValidateIf((_object, value) => value !== null)
  @IsInt()
  @Min(0)
  @Max(1_000_000)
  videosPerMonth: number | null;
}

export class CreatePlanDto {
  @ApiProperty({ example: 'pro_annual', description: 'Stable key, lowercase' })
  @Matches(/^[a-z][a-z0-9_]{1,39}$/, { message: 'code must be lowercase letters, digits or _' })
  code: string;

  @ApiProperty({ example: 'Pro' })
  @IsString()
  @MinLength(1)
  @MaxLength(60)
  name: string;

  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @ApiProperty({ example: 24900, description: 'What the app shows, in cents a month' })
  @IsInt()
  @Min(0)
  @Max(10_000_000)
  monthlyPriceCents: number;

  @ApiPropertyOptional({ example: 'price_1Q...', description: 'The recurring Stripe Price' })
  @IsOptional()
  @Matches(/^price_[\w]{3,100}$/, {
    message: 'stripePriceId must be a Stripe price id (price_...)',
  })
  stripePriceId?: string;

  @ApiProperty({ type: PlanLimitsInputDto })
  @ValidateNested()
  @Type(() => PlanLimitsInputDto)
  limits: PlanLimitsInputDto;

  @ApiPropertyOptional({ default: 0 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1000)
  position?: number;
}

export class UpdatePlanDto extends PartialType(OmitType(CreatePlanDto, ['code'] as const)) {
  @ApiProperty({ description: 'The version you last read' })
  @IsInt()
  @Min(1)
  version: number;

  @ApiPropertyOptional({ description: 'Retired plans keep their subscribers but cannot be chosen' })
  @IsOptional()
  @IsBoolean()
  active?: boolean;
}

export class AdminPlanDto extends PlanDto {
  @ApiPropertyOptional({ nullable: true, type: String })
  stripePriceId: string | null;

  @ApiProperty()
  active: boolean;

  @ApiProperty()
  position: number;

  @ApiProperty()
  version: number;
}
