import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';

import { RequirePermissions } from '../authz/decorators.js';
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
}
