import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsDateString,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  MinLength,
  ValidateIf,
} from 'class-validator';

import { PageQueryDto } from '../../common/http/pagination.dto.js';
import { SUBSCRIPTION_STATUSES, type SubscriptionStatus } from '../../database/schema/index.js';
import { PLATFORM_ROLES, type PlatformRole } from '../authz/permissions.js';
import { SubscriptionDto } from '../billing/billing.dto.js';
import { PaymentAccountDto } from '../payments/payments.dto.js';

export class AdminCompanyQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ description: 'Part of the company name' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;

  @ApiPropertyOptional({ enum: [...SUBSCRIPTION_STATUSES, 'none'] })
  @IsOptional()
  @IsIn([...SUBSCRIPTION_STATUSES, 'none'])
  subscription?: SubscriptionStatus | 'none';

  @ApiPropertyOptional({ description: 'Only suspended companies' })
  @IsOptional()
  @IsIn(['true', 'false'])
  suspended?: 'true' | 'false';
}

export class AdminCompanyDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;

  @ApiProperty()
  memberCount: number;

  @ApiPropertyOptional({ nullable: true, type: String, description: 'Plan code' })
  plan: string | null;

  @ApiPropertyOptional({
    enum: SUBSCRIPTION_STATUSES,
    nullable: true,
    description: 'Null until the company first opens billing',
  })
  subscriptionStatus: SubscriptionStatus | null;

  @ApiPropertyOptional({ nullable: true, type: Date })
  suspendedAt: Date | null;

  @ApiProperty()
  createdAt: Date;
}

export class AdminCompanyPageDto {
  @ApiProperty({ type: [AdminCompanyDto] })
  items: AdminCompanyDto[];

  @ApiPropertyOptional({ nullable: true, type: String })
  nextCursor: string | null;
}

export class AdminMemberDto {
  @ApiProperty({ format: 'uuid' })
  userId: string;

  @ApiPropertyOptional({ nullable: true, type: String })
  email: string | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  displayName: string | null;

  @ApiProperty()
  role: string;

  @ApiProperty()
  status: string;
}

export class AdminCompanyCountsDto {
  @ApiProperty()
  projects: number;

  @ApiProperty()
  customers: number;

  @ApiProperty({ description: 'Online and recorded payments that succeeded, all time' })
  paymentsCents: number;
}

export class AdminCompanyDetailDto extends AdminCompanyDto {
  @ApiPropertyOptional({ nullable: true, type: String })
  suspendedReason: string | null;

  @ApiProperty({ type: [AdminMemberDto] })
  members: AdminMemberDto[];

  @ApiProperty({ type: SubscriptionDto })
  subscription: SubscriptionDto;

  @ApiProperty({ type: PaymentAccountDto })
  paymentAccount: PaymentAccountDto;

  @ApiProperty({ type: AdminCompanyCountsDto })
  counts: AdminCompanyCountsDto;
}

export class SuspendCompanyDto {
  @ApiProperty({ example: 'Chargebacks under review', maxLength: 500 })
  @IsString()
  @MinLength(3)
  @MaxLength(500)
  reason: string;
}

export class SetSubscriptionDto {
  @ApiProperty({ example: 'business' })
  @Matches(/^[a-z][a-z0-9_]{1,39}$/, { message: 'planCode must be a plan code' })
  planCode: string;

  @ApiProperty({
    enum: ['comped', 'trialing'],
    description: 'comped: free (partners, pilots). trialing: a longer trial.',
  })
  @IsIn(['comped', 'trialing'])
  status: 'comped' | 'trialing';

  @ApiPropertyOptional({
    nullable: true,
    type: String,
    description: 'Until when. Required for a trial; null comps with no end.',
  })
  @ValidateIf((_object, value) => value !== null && value !== undefined)
  @IsDateString()
  until?: string | null;
}

export class AdminUserQueryDto {
  @ApiProperty({ description: 'Start of the email address', minLength: 2 })
  @IsString()
  @MinLength(2)
  @MaxLength(320)
  email: string;
}

export class AdminUserMembershipDto {
  @ApiProperty({ format: 'uuid' })
  companyId: string;

  @ApiProperty()
  companyName: string;

  @ApiProperty()
  role: string;

  @ApiProperty()
  status: string;
}

export class AdminUserDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiPropertyOptional({ nullable: true, type: String })
  email: string | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  displayName: string | null;

  @ApiPropertyOptional({ enum: PLATFORM_ROLES, nullable: true })
  platformRole: PlatformRole | null;

  @ApiProperty({ type: [AdminUserMembershipDto] })
  memberships: AdminUserMembershipDto[];

  @ApiProperty()
  createdAt: Date;
}

export class SetPlatformRoleDto {
  @ApiProperty({
    enum: PLATFORM_ROLES,
    nullable: true,
    description: 'null takes staff access away',
  })
  @ValidateIf((_object, value) => value !== null)
  @IsIn(PLATFORM_ROLES)
  role: PlatformRole | null;
}

export class AdminAuditQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  companyId?: string;

  @ApiPropertyOptional({
    example: 'company.suspended',
    description: 'Exact action, or a prefix ending in "."',
  })
  @IsOptional()
  @Matches(/^[a-z_.]{2,80}$/, { message: 'action must be like company.suspended or company.' })
  action?: string;

  @ApiPropertyOptional({ description: 'Only platform events (no company): plans, staff roles' })
  @IsOptional()
  @IsIn(['true', 'false'])
  platformOnly?: 'true' | 'false';
}

export class AdminAuditEventDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  occurredAt: Date;

  @ApiPropertyOptional({ format: 'uuid', nullable: true, type: String })
  companyId: string | null;

  @ApiProperty()
  actorType: string;

  @ApiPropertyOptional({ format: 'uuid', nullable: true, type: String })
  actorUserId: string | null;

  @ApiProperty()
  action: string;

  @ApiProperty()
  targetType: string;

  @ApiPropertyOptional({ format: 'uuid', nullable: true, type: String })
  targetId: string | null;

  @ApiPropertyOptional({ nullable: true, type: Object })
  changes: Record<string, unknown> | null;

  @ApiPropertyOptional({ nullable: true, type: Object })
  metadata: Record<string, unknown> | null;
}

export class AdminAuditPageDto {
  @ApiProperty({ type: [AdminAuditEventDto] })
  items: AdminAuditEventDto[];

  @ApiPropertyOptional({ nullable: true, type: String })
  nextCursor: string | null;
}

export class SubscriptionCountDto {
  @ApiProperty({ enum: SUBSCRIPTION_STATUSES })
  status: SubscriptionStatus;

  @ApiProperty()
  count: number;
}

export class AdminMetricsDto {
  @ApiProperty({ example: '2026-12' })
  period: string;

  @ApiProperty()
  companies: number;

  @ApiProperty({ description: 'Made in the last 30 days' })
  newCompanies: number;

  @ApiProperty()
  suspendedCompanies: number;

  @ApiProperty({ type: [SubscriptionCountDto] })
  subscriptions: SubscriptionCountDto[];

  @ApiProperty({
    description:
      'Monthly recurring revenue: list prices of active and past-due paid plans, in cents',
  })
  mrrCents: number;

  @ApiProperty({ description: 'Renders requested this month, all companies' })
  renders: number;

  @ApiProperty()
  videos: number;

  @ApiProperty({
    description: 'Client payments that succeeded this month, in cents (all currencies added)',
  })
  clientPaymentsCents: number;

  @ApiProperty()
  clientPaymentsCount: number;

  @ApiProperty({ description: "Nechtr's fees on this month's online client payments, in cents" })
  platformFeesCents: number;
}
