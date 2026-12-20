import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import {
  ApiAcceptedResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiHeader,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';

import { AppError } from '../../common/errors/app-error.js';
import { RequirePermissions } from '../authz/decorators.js';
import { DocumentRequestedDto } from '../documents/documents.dto.js';
import {
  CreatePlanDto,
  LightingPlanDto,
  PlanSyncResultDto,
  SyncPlanDto,
  UpdatePlanDto,
} from './lighting-plan.dto.js';
import { LightingPlansService } from './lighting-plans.service.js';

@ApiTags('lighting plan')
@Controller({ path: 'projects/:projectId/plan', version: '1' })
export class LightingPlansController {
  constructor(private readonly plans: LightingPlansService) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions('plan.edit')
  @ApiOperation({
    summary: "Start the project's top-down lighting plan (audited)",
    description:
      'One per project. Over a blank grid (units are feet), or an uploaded satellite image or site ' +
      'drawing (units are its pixels; set the scale with feetPerUnit or a measured line).',
  })
  @ApiCreatedResponse({ type: LightingPlanDto })
  @ApiConflictResponse({ description: 'plan_exists' })
  @ApiUnprocessableEntityResponse({
    description: 'base_image_required, blank_base_has_image, media_not_ready or size_required',
  })
  create(
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Body() body: CreatePlanDto,
  ): Promise<LightingPlanDto> {
    return this.plans.create(projectId, body);
  }

  @Get()
  @RequirePermissions('plan.read')
  @ApiOperation({
    summary: 'The plan with every zone, marker, fixture and run, measured',
    description:
      "Run lengths are measured from the drawing; voltages come from the survey's check once a " +
      "run's lengths are sent to it. issues lists what is missing or out of date.",
  })
  @ApiOkResponse({ type: LightingPlanDto })
  @ApiNotFoundResponse({ description: 'project_not_found or lighting_plan_not_found' })
  get(@Param('projectId', new ParseUUIDPipe()) projectId: string): Promise<LightingPlanDto> {
    return this.plans.get(projectId);
  }

  @Patch()
  @RequirePermissions('plan.edit')
  @ApiOperation({ summary: 'Change the base layer, scale, north or notes (audited)' })
  @ApiOkResponse({ type: LightingPlanDto })
  @ApiConflictResponse({ description: 'version_conflict: reload and retry' })
  update(
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Body() body: UpdatePlanDto,
  ): Promise<LightingPlanDto> {
    return this.plans.update(projectId, body);
  }

  @Delete()
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions('plan.edit')
  @ApiOperation({ summary: 'Delete the plan and everything on it (audited)' })
  @ApiNoContentResponse()
  remove(@Param('projectId', new ParseUUIDPipe()) projectId: string): Promise<void> {
    return this.plans.remove(projectId);
  }

  @Post('sync-survey')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('plan.edit', 'survey.edit')
  @ApiOperation({
    summary: "Send the drawn runs' fixtures and lengths to the site survey (audited)",
    description:
      "Each drawn run's fixtures, in order with their cable and legs, replace that survey run's " +
      'list. Then the voltage-drop check and the BOM work from the drawing.',
  })
  @ApiOkResponse({ type: PlanSyncResultDto })
  @ApiNotFoundResponse({ description: 'lighting_plan_not_found or site_survey_not_found' })
  sync(
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Body() body: SyncPlanDto,
  ): Promise<PlanSyncResultDto> {
    return this.plans.sync(projectId, body);
  }

  @Post('pdf')
  @HttpCode(HttpStatus.ACCEPTED)
  @RequirePermissions('plan.read', 'document.create')
  @ApiOperation({
    summary: 'Make the printable installer plan PDF (audited)',
    description:
      'The drawing with numbered fixtures, a scale bar and north arrow, then the fixture ' +
      'schedule, runs and transformers. No prices. Returns 202; follow GET /v1/documents/{id}.',
  })
  @ApiHeader({ name: 'Idempotency-Key', required: false, description: 'Retry-safe requests' })
  @ApiAcceptedResponse({ type: DocumentRequestedDto })
  @ApiNotFoundResponse({ description: 'project_not_found or lighting_plan_not_found' })
  requestPdf(
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Headers('idempotency-key') idempotencyKey?: string,
  ): Promise<DocumentRequestedDto> {
    if (idempotencyKey !== undefined && !/^[\w.:-]{1,200}$/.test(idempotencyKey)) {
      throw AppError.badRequest(
        'invalid_idempotency_key',
        'Idempotency-Key must be 1 to 200 letters, digits or . : _ -',
      );
    }

    return this.plans.requestPdf(projectId, idempotencyKey);
  }
}
