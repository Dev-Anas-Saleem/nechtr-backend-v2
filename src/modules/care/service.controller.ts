import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseBoolPipe,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';

import { RequirePermissions } from '../authz/decorators.js';
import { ServiceAgreementsService } from './service-agreements.service.js';
import { ServicePlansService } from './service-plans.service.js';
import { ServiceVisitsService } from './service-visits.service.js';
import {
  CancelServiceAgreementDto,
  CancelServiceVisitDto,
  CompleteServiceVisitDto,
  CreateServiceAgreementDto,
  CreateServicePlanDto,
  CreateServiceVisitDto,
  CreateVisitItemDto,
  OpenMaintenanceVisitDto,
  ScheduleServiceVisitDto,
  ServiceAgreementDto,
  ServiceAgreementQueryDto,
  ServicePlanDto,
  ServiceVisitDto,
  ServiceVisitQueryDto,
  UpdateServiceAgreementDto,
  UpdateServicePlanDto,
  UpdateServiceVisitDto,
  UpdateVisitChecklistItemDto,
} from './service.dto.js';

const PLAN_ID = 'planId';
const AGREEMENT_ID = 'agreementId';
const VISIT_ID = 'visitId';
const NOT_BOOKED = 'not_booked: installers work only the visits they are booked on';

@ApiTags('service')
@Controller({ version: '1' })
export class ServiceController {
  constructor(
    private readonly plans: ServicePlansService,
    private readonly agreements: ServiceAgreementsService,
    private readonly visits: ServiceVisitsService,
  ) {}

  // ---- Plans ----

  @Get('service-plans')
  @RequirePermissions('agreement.read')
  @ApiOperation({ summary: 'The service plans the company sells' })
  @ApiQuery({ name: 'includeInactive', required: false, type: Boolean })
  @ApiOkResponse({ type: [ServicePlanDto] })
  listPlans(
    @Query('includeInactive', new ParseBoolPipe({ optional: true })) includeInactive?: boolean,
  ): Promise<ServicePlanDto[]> {
    return this.plans.list(includeInactive ?? false);
  }

  @Post('service-plans')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions('company.settings.edit')
  @ApiOperation({ summary: 'Add a service plan' })
  @ApiCreatedResponse({ type: ServicePlanDto })
  createPlan(@Body() body: CreateServicePlanDto): Promise<ServicePlanDto> {
    return this.plans.create(body);
  }

  @Get(`service-plans/:${PLAN_ID}`)
  @RequirePermissions('agreement.read')
  @ApiOperation({ summary: 'A service plan' })
  @ApiOkResponse({ type: ServicePlanDto })
  @ApiNotFoundResponse({ description: 'service_plan_not_found' })
  getPlan(@Param(PLAN_ID, new ParseUUIDPipe()) id: string): Promise<ServicePlanDto> {
    return this.plans.get(id);
  }

  @Patch(`service-plans/:${PLAN_ID}`)
  @RequirePermissions('company.settings.edit')
  @ApiOperation({ summary: 'Change a plan (new sign-ups only) or switch it off' })
  @ApiOkResponse({ type: ServicePlanDto })
  @ApiConflictResponse({ description: 'version_conflict' })
  updatePlan(
    @Param(PLAN_ID, new ParseUUIDPipe()) id: string,
    @Body() body: UpdateServicePlanDto,
  ): Promise<ServicePlanDto> {
    return this.plans.update(id, body);
  }

  @Delete(`service-plans/:${PLAN_ID}`)
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions('company.settings.edit')
  @ApiOperation({ summary: 'Delete a plan nobody signed up to' })
  @ApiNoContentResponse()
  @ApiConflictResponse({ description: 'plan_in_use' })
  removePlan(@Param(PLAN_ID, new ParseUUIDPipe()) id: string): Promise<void> {
    return this.plans.remove(id);
  }

  // ---- Agreements ----

  @Post('projects/:projectId/service-agreements')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions('agreement.edit')
  @ApiOperation({
    summary: "Sign the project's client up to a plan (drafts the invoice; project to in_service)",
  })
  @ApiCreatedResponse({ type: ServiceAgreementDto })
  @ApiNotFoundResponse({ description: 'project_not_found, service_plan_not_found' })
  @ApiConflictResponse({
    description: 'agreement_exists, plan_inactive, property_required, id_conflict',
  })
  createAgreement(
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Body() body: CreateServiceAgreementDto,
  ): Promise<ServiceAgreementDto> {
    return this.agreements.create(projectId, body);
  }

  @Get('service-agreements')
  @RequirePermissions('agreement.read')
  @ApiOperation({ summary: 'Service agreements, next visit due first' })
  @ApiOkResponse({ type: [ServiceAgreementDto] })
  listAgreements(@Query() query: ServiceAgreementQueryDto): Promise<ServiceAgreementDto[]> {
    return this.agreements.list(query);
  }

  @Get(`service-agreements/:${AGREEMENT_ID}`)
  @RequirePermissions('agreement.read')
  @ApiOperation({ summary: 'A service agreement' })
  @ApiOkResponse({ type: ServiceAgreementDto })
  @ApiNotFoundResponse({ description: 'service_agreement_not_found' })
  getAgreement(@Param(AGREEMENT_ID, new ParseUUIDPipe()) id: string): Promise<ServiceAgreementDto> {
    return this.agreements.get(id);
  }

  @Patch(`service-agreements/:${AGREEMENT_ID}`)
  @RequirePermissions('agreement.edit')
  @ApiOperation({ summary: 'Auto-renew, next visit date, next-term price, notes' })
  @ApiOkResponse({ type: ServiceAgreementDto })
  @ApiConflictResponse({ description: 'version_conflict, agreement_ended' })
  updateAgreement(
    @Param(AGREEMENT_ID, new ParseUUIDPipe()) id: string,
    @Body() body: UpdateServiceAgreementDto,
  ): Promise<ServiceAgreementDto> {
    return this.agreements.update(id, body);
  }

  @Post(`service-agreements/:${AGREEMENT_ID}/cancel`)
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('agreement.edit')
  @ApiOperation({ summary: 'Cancel it now (its open maintenance visits are cancelled too)' })
  @ApiOkResponse({ type: ServiceAgreementDto })
  @ApiConflictResponse({ description: 'agreement_ended' })
  cancelAgreement(
    @Param(AGREEMENT_ID, new ParseUUIDPipe()) id: string,
    @Body() body: CancelServiceAgreementDto,
  ): Promise<ServiceAgreementDto> {
    return this.agreements.cancel(id, body);
  }

  @Post(`service-agreements/:${AGREEMENT_ID}/visits`)
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions('service.manage')
  @ApiOperation({
    summary: 'Open the next maintenance visit now, without waiting for the reminder',
  })
  @ApiCreatedResponse({ type: ServiceVisitDto })
  @ApiConflictResponse({ description: 'visit_already_open, agreement_ended' })
  openVisit(
    @Param(AGREEMENT_ID, new ParseUUIDPipe()) id: string,
    @Body() body: OpenMaintenanceVisitDto,
  ): Promise<ServiceVisitDto> {
    return this.agreements.openVisit(id, body);
  }

  // ---- Visits ----

  @Post('projects/:projectId/service-visits')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions('service.manage')
  @ApiOperation({ summary: 'Open a repair, warranty or one-off maintenance visit' })
  @ApiCreatedResponse({ type: ServiceVisitDto })
  @ApiConflictResponse({ description: 'property_required, id_conflict' })
  createVisit(
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Body() body: CreateServiceVisitDto,
  ): Promise<ServiceVisitDto> {
    return this.visits.create(projectId, body);
  }

  @Get('service-visits')
  @RequirePermissions('service.read')
  @ApiOperation({ summary: 'Service visits, soonest due first (installers: theirs only)' })
  @ApiOkResponse({ type: [ServiceVisitDto] })
  listVisits(@Query() query: ServiceVisitQueryDto): Promise<ServiceVisitDto[]> {
    return this.visits.list(query);
  }

  @Get(`service-visits/:${VISIT_ID}`)
  @RequirePermissions('service.read')
  @ApiOperation({ summary: 'A service visit: booking, checklist, work log' })
  @ApiOkResponse({ type: ServiceVisitDto })
  @ApiNotFoundResponse({ description: 'service_visit_not_found' })
  @ApiForbiddenResponse({ description: NOT_BOOKED })
  getVisit(@Param(VISIT_ID, new ParseUUIDPipe()) id: string): Promise<ServiceVisitDto> {
    return this.visits.get(id);
  }

  @Patch(`service-visits/:${VISIT_ID}`)
  @RequirePermissions('service.work')
  @ApiOperation({ summary: 'Title, due date, notes, the summary for the client' })
  @ApiOkResponse({ type: ServiceVisitDto })
  @ApiForbiddenResponse({ description: NOT_BOOKED })
  @ApiConflictResponse({ description: 'version_conflict, visit_closed' })
  updateVisit(
    @Param(VISIT_ID, new ParseUUIDPipe()) id: string,
    @Body() body: UpdateServiceVisitDto,
  ): Promise<ServiceVisitDto> {
    return this.visits.update(id, body);
  }

  @Post(`service-visits/:${VISIT_ID}/schedule`)
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions('service.manage')
  @ApiOperation({ summary: 'Book it on the team calendar (the client is told)' })
  @ApiCreatedResponse({ type: ServiceVisitDto })
  @ApiConflictResponse({ description: 'visit_already_booked, schedule_conflict, visit_closed' })
  scheduleVisit(
    @Param(VISIT_ID, new ParseUUIDPipe()) id: string,
    @Body() body: ScheduleServiceVisitDto,
  ): Promise<ServiceVisitDto> {
    return this.visits.schedule(id, body);
  }

  @Patch(`service-visits/:${VISIT_ID}/checklist/:itemId`)
  @RequirePermissions('service.work')
  @ApiOperation({ summary: 'Tick a checklist step, or add a note to it' })
  @ApiOkResponse({ type: ServiceVisitDto })
  @ApiNotFoundResponse({ description: 'checklist_item_not_found' })
  @ApiForbiddenResponse({ description: NOT_BOOKED })
  updateChecklistItem(
    @Param(VISIT_ID, new ParseUUIDPipe()) id: string,
    @Param('itemId') itemId: string,
    @Body() body: UpdateVisitChecklistItemDto,
  ): Promise<ServiceVisitDto> {
    return this.visits.updateChecklistItem(id, itemId, body);
  }

  @Post(`service-visits/:${VISIT_ID}/items`)
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions('service.work')
  @ApiOperation({ summary: 'Log work on an asset (or the whole system)' })
  @ApiCreatedResponse({ type: ServiceVisitDto })
  @ApiForbiddenResponse({ description: NOT_BOOKED })
  @ApiConflictResponse({ description: 'asset_wrong_property, visit_closed, id_conflict' })
  addItem(
    @Param(VISIT_ID, new ParseUUIDPipe()) id: string,
    @Body() body: CreateVisitItemDto,
  ): Promise<ServiceVisitDto> {
    return this.visits.addItem(id, body);
  }

  @Post(`service-visits/:${VISIT_ID}/complete`)
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('service.work')
  @ApiOperation({ summary: 'Finish it: makes the report for the client, moves the next visit on' })
  @ApiOkResponse({ type: ServiceVisitDto })
  @ApiForbiddenResponse({ description: NOT_BOOKED })
  @ApiConflictResponse({ description: 'version_conflict, visit_closed' })
  completeVisit(
    @Param(VISIT_ID, new ParseUUIDPipe()) id: string,
    @Body() body: CompleteServiceVisitDto,
  ): Promise<ServiceVisitDto> {
    return this.visits.complete(id, body);
  }

  @Post(`service-visits/:${VISIT_ID}/cancel`)
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('service.manage')
  @ApiOperation({ summary: 'Cancel it, and its booking' })
  @ApiOkResponse({ type: ServiceVisitDto })
  @ApiConflictResponse({ description: 'visit_closed' })
  cancelVisit(
    @Param(VISIT_ID, new ParseUUIDPipe()) id: string,
    @Body() body: CancelServiceVisitDto,
  ): Promise<ServiceVisitDto> {
    return this.visits.cancel(id, body);
  }
}
