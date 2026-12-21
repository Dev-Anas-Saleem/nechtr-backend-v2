import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';

import { RequirePlatformRoles } from '../authz/decorators.js';
import { AdminPlanDto, CreatePlanDto, UpdatePlanDto } from '../billing/billing.dto.js';
import { PlansService } from '../billing/plans.service.js';
import {
  AdminAuditPageDto,
  AdminAuditQueryDto,
  AdminCompanyDetailDto,
  AdminCompanyPageDto,
  AdminCompanyQueryDto,
  AdminMetricsDto,
  AdminUserDto,
  AdminUserQueryDto,
  SetPlatformRoleDto,
  SetSubscriptionDto,
  SuspendCompanyDto,
} from './admin.dto.js';
import { AdminService } from './admin.service.js';

/**
 * Admin controls (web only) for Nechtr staff: super_admin can do everything; support can look,
 * suspend and reactivate. Cross-company by design, so every route needs a platform role.
 */
@ApiTags('admin')
@Controller({ path: 'admin', version: '1' })
export class AdminController {
  constructor(
    private readonly admin: AdminService,
    private readonly plans: PlansService,
  ) {}

  // ---- Companies ----

  @Get('companies')
  @RequirePlatformRoles('super_admin', 'support')
  @ApiOperation({ summary: 'Admin: companies, newest first, with plan and status' })
  @ApiOkResponse({ type: AdminCompanyPageDto })
  listCompanies(@Query() query: AdminCompanyQueryDto): Promise<AdminCompanyPageDto> {
    return this.admin.listCompanies(query);
  }

  @Get('companies/:companyId')
  @RequirePlatformRoles('super_admin', 'support')
  @ApiOperation({
    summary: 'Admin: one company: members, subscription and usage, payment account, counts',
    description: 'Audited as admin.company_viewed.',
  })
  @ApiOkResponse({ type: AdminCompanyDetailDto })
  getCompany(
    @Param('companyId', new ParseUUIDPipe()) companyId: string,
  ): Promise<AdminCompanyDetailDto> {
    return this.admin.getCompany(companyId);
  }

  @Post('companies/:companyId/suspend')
  @HttpCode(HttpStatus.OK)
  @RequirePlatformRoles('super_admin', 'support')
  @ApiOperation({
    summary: 'Admin: suspend a company; its members get 403 company_suspended until reactivated',
  })
  @ApiOkResponse({ type: AdminCompanyDetailDto })
  @ApiConflictResponse({ description: 'company_already_suspended' })
  suspend(
    @Param('companyId', new ParseUUIDPipe()) companyId: string,
    @Body() body: SuspendCompanyDto,
  ): Promise<AdminCompanyDetailDto> {
    return this.admin.suspend(companyId, body.reason);
  }

  @Post('companies/:companyId/reactivate')
  @HttpCode(HttpStatus.OK)
  @RequirePlatformRoles('super_admin', 'support')
  @ApiOperation({ summary: 'Admin: lift a suspension' })
  @ApiOkResponse({ type: AdminCompanyDetailDto })
  reactivate(
    @Param('companyId', new ParseUUIDPipe()) companyId: string,
  ): Promise<AdminCompanyDetailDto> {
    return this.admin.reactivate(companyId);
  }

  @Put('companies/:companyId/subscription')
  @RequirePlatformRoles('super_admin')
  @ApiOperation({
    summary: 'Admin: give a company a plan for free (comped) or a longer trial',
    description:
      'Refused while the company pays through Stripe; change that subscription in Stripe.',
  })
  @ApiOkResponse({ type: AdminCompanyDetailDto })
  @ApiConflictResponse({ description: 'has_stripe_subscription' })
  setSubscription(
    @Param('companyId', new ParseUUIDPipe()) companyId: string,
    @Body() body: SetSubscriptionDto,
  ): Promise<AdminCompanyDetailDto> {
    return this.admin.setSubscription(companyId, body);
  }

  // ---- Plans ----

  @Get('plans')
  @RequirePlatformRoles('super_admin', 'support')
  @ApiOperation({ summary: 'Admin: every plan, retired ones too, with its Stripe price' })
  @ApiOkResponse({ type: [AdminPlanDto] })
  listPlans(): Promise<AdminPlanDto[]> {
    return this.plans.listAll();
  }

  @Post('plans')
  @RequirePlatformRoles('super_admin')
  @ApiOperation({ summary: 'Admin: add a plan' })
  @ApiCreatedResponse({ type: AdminPlanDto })
  @ApiConflictResponse({ description: 'plan_code_taken, stripe_price_taken' })
  createPlan(@Body() body: CreatePlanDto): Promise<AdminPlanDto> {
    return this.plans.create(body);
  }

  @Patch('plans/:planId')
  @RequirePlatformRoles('super_admin')
  @ApiOperation({
    summary: 'Admin: change a plan: price shown, Stripe price, limits, or retire it',
    description: 'New limits apply to every company on the plan at once.',
  })
  @ApiOkResponse({ type: AdminPlanDto })
  @ApiConflictResponse({ description: 'version_conflict, stripe_price_taken' })
  updatePlan(
    @Param('planId', new ParseUUIDPipe()) planId: string,
    @Body() body: UpdatePlanDto,
  ): Promise<AdminPlanDto> {
    return this.plans.update(planId, body);
  }

  // ---- Staff ----

  @Get('users')
  @RequirePlatformRoles('super_admin', 'support')
  @ApiOperation({ summary: 'Admin: find people by the start of their email, with their companies' })
  @ApiOkResponse({ type: [AdminUserDto] })
  findUsers(@Query() query: AdminUserQueryDto): Promise<AdminUserDto[]> {
    return this.admin.findUsers(query.email);
  }

  @Put('users/:userId/platform-role')
  @RequirePlatformRoles('super_admin')
  @ApiOperation({ summary: 'Admin: give or take Nechtr staff access (not your own)' })
  @ApiOkResponse({ type: AdminUserDto })
  @ApiConflictResponse({ description: 'cannot_change_own_role' })
  setPlatformRole(
    @Param('userId', new ParseUUIDPipe()) userId: string,
    @Body() body: SetPlatformRoleDto,
  ): Promise<AdminUserDto> {
    return this.admin.setPlatformRole(userId, body.role);
  }

  // ---- Numbers and history ----

  @Get('metrics')
  @RequirePlatformRoles('super_admin', 'support')
  @ApiOperation({
    summary: 'Admin: companies, subscriptions, MRR, AI usage and client payments this month',
  })
  @ApiOkResponse({ type: AdminMetricsDto })
  metrics(): Promise<AdminMetricsDto> {
    return this.admin.metrics();
  }

  @Get('audit')
  @RequirePlatformRoles('super_admin', 'support')
  @ApiOperation({ summary: 'Admin: the audit log across companies, newest first' })
  @ApiOkResponse({ type: AdminAuditPageDto })
  auditLog(@Query() query: AdminAuditQueryDto): Promise<AdminAuditPageDto> {
    return this.admin.auditLog(query);
  }
}
