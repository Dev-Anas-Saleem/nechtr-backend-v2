import {
  Body,
  Controller,
  Delete,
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
  CreateMarkerDto,
  CreatePlanFixtureDto,
  CreatePlanRunDto,
  CreateZoneDto,
  LightingPlanDto,
  UpdateMarkerDto,
  UpdatePlanFixtureDto,
  UpdatePlanRunDto,
  UpdateZoneDto,
} from './lighting-plan.dto.js';
import { PlanItemsService } from './plan-items.service.js';

/** Zones, markers, fixtures and runs on the plan. Each write answers with the whole plan. */
@ApiTags('lighting plan')
@Controller({ path: 'projects/:projectId/plan', version: '1' })
export class PlanItemsController {
  constructor(private readonly items: PlanItemsService) {}

  @Post('zones')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions('plan.edit')
  @ApiOperation({ summary: 'Add a zone: a named outline (Front yard, Driveway) (audited)' })
  @ApiCreatedResponse({ type: LightingPlanDto, description: 'The whole plan' })
  createZone(
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Body() body: CreateZoneDto,
  ): Promise<LightingPlanDto> {
    return this.items.createZone(projectId, body);
  }

  @Patch('zones/:zoneId')
  @RequirePermissions('plan.edit')
  @ApiOperation({ summary: 'Change a zone (audited)' })
  @ApiOkResponse({ type: LightingPlanDto, description: 'The whole plan' })
  @ApiNotFoundResponse({ description: 'plan_zone_not_found' })
  @ApiConflictResponse({ description: 'version_conflict: reload and retry' })
  updateZone(
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Param('zoneId', new ParseUUIDPipe()) zoneId: string,
    @Body() body: UpdateZoneDto,
  ): Promise<LightingPlanDto> {
    return this.items.updateZone(projectId, zoneId, body);
  }

  @Delete('zones/:zoneId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions('plan.edit')
  @ApiOperation({ summary: 'Remove a zone (audited)' })
  @ApiNoContentResponse()
  removeZone(
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Param('zoneId', new ParseUUIDPipe()) zoneId: string,
  ): Promise<void> {
    return this.items.removeZone(projectId, zoneId);
  }

  @Post('markers')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions('plan.edit')
  @ApiOperation({ summary: 'Add a marker: a survey transformer, a hub or a note (audited)' })
  @ApiCreatedResponse({ type: LightingPlanDto, description: 'The whole plan' })
  @ApiUnprocessableEntityResponse({
    description: 'transformer_not_found, site_survey_not_found or transformer_already_placed (409)',
  })
  createMarker(
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Body() body: CreateMarkerDto,
  ): Promise<LightingPlanDto> {
    return this.items.createMarker(projectId, body);
  }

  @Patch('markers/:markerId')
  @RequirePermissions('plan.edit')
  @ApiOperation({ summary: 'Change a marker (audited)' })
  @ApiOkResponse({ type: LightingPlanDto, description: 'The whole plan' })
  @ApiNotFoundResponse({ description: 'plan_marker_not_found' })
  @ApiConflictResponse({ description: 'version_conflict: reload and retry' })
  updateMarker(
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Param('markerId', new ParseUUIDPipe()) markerId: string,
    @Body() body: UpdateMarkerDto,
  ): Promise<LightingPlanDto> {
    return this.items.updateMarker(projectId, markerId, body);
  }

  @Delete('markers/:markerId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions('plan.edit')
  @ApiOperation({ summary: 'Remove a marker (audited)' })
  @ApiNoContentResponse()
  removeMarker(
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Param('markerId', new ParseUUIDPipe()) markerId: string,
  ): Promise<void> {
    return this.items.removeMarker(projectId, markerId);
  }

  @Post('fixtures')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions('plan.edit')
  @ApiOperation({ summary: 'Add a fixture, on a run and linked to its photo placements (audited)' })
  @ApiCreatedResponse({ type: LightingPlanDto, description: 'The whole plan' })
  @ApiUnprocessableEntityResponse({
    description: 'fixture_unavailable, placement_fixture_mismatch or placement_not_found',
  })
  createFixture(
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Body() body: CreatePlanFixtureDto,
  ): Promise<LightingPlanDto> {
    return this.items.createFixture(projectId, body);
  }

  @Patch('fixtures/:fixtureId')
  @RequirePermissions('plan.edit')
  @ApiOperation({ summary: 'Change a fixture (audited)' })
  @ApiOkResponse({ type: LightingPlanDto, description: 'The whole plan' })
  @ApiNotFoundResponse({ description: 'plan_fixture_not_found' })
  @ApiConflictResponse({ description: 'version_conflict: reload and retry' })
  updateFixture(
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Param('fixtureId', new ParseUUIDPipe()) fixtureId: string,
    @Body() body: UpdatePlanFixtureDto,
  ): Promise<LightingPlanDto> {
    return this.items.updateFixture(projectId, fixtureId, body);
  }

  @Delete('fixtures/:fixtureId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions('plan.edit')
  @ApiOperation({ summary: 'Remove a fixture (audited)' })
  @ApiNoContentResponse()
  removeFixture(
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Param('fixtureId', new ParseUUIDPipe()) fixtureId: string,
  ): Promise<void> {
    return this.items.removeFixture(projectId, fixtureId);
  }

  @Post('runs')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions('plan.edit')
  @ApiOperation({ summary: 'Draw a survey wire run from its transformer (audited)' })
  @ApiCreatedResponse({ type: LightingPlanDto, description: 'The whole plan' })
  @ApiUnprocessableEntityResponse({ description: 'wire_run_not_found or run_already_drawn (409)' })
  createRun(
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Body() body: CreatePlanRunDto,
  ): Promise<LightingPlanDto> {
    return this.items.createRun(projectId, body);
  }

  @Patch('runs/:runId')
  @RequirePermissions('plan.edit')
  @ApiOperation({ summary: 'Change a drawn run: its path or fixtures (audited)' })
  @ApiOkResponse({ type: LightingPlanDto, description: 'The whole plan' })
  @ApiNotFoundResponse({ description: 'plan_wire_run_not_found' })
  @ApiConflictResponse({ description: 'version_conflict: reload and retry' })
  updateRun(
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Param('runId', new ParseUUIDPipe()) runId: string,
    @Body() body: UpdatePlanRunDto,
  ): Promise<LightingPlanDto> {
    return this.items.updateRun(projectId, runId, body);
  }

  @Delete('runs/:runId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions('plan.edit')
  @ApiOperation({ summary: 'Take a run off the plan; its fixtures stay, unwired (audited)' })
  @ApiNoContentResponse()
  removeRun(
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Param('runId', new ParseUUIDPipe()) runId: string,
  ): Promise<void> {
    return this.items.removeRun(projectId, runId);
  }
}
