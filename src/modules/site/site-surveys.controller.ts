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
} from '@nestjs/swagger';

import { RequirePermissions } from '../authz/decorators.js';
import {
  CreatePowerSourceDto,
  CreateSurveyAreaDto,
  CreateSurveyDto,
  PowerSourceDto,
  SurveyAreaDto,
  SurveyDto,
  UpdatePowerSourceDto,
  UpdateSurveyAreaDto,
  UpdateSurveyDto,
} from './site-surveys.dto.js';
import { SiteSurveysService } from './site-surveys.service.js';
import { SurveyItemsService } from './survey-items.service.js';

@ApiTags('site survey')
@Controller({ path: 'projects/:projectId/survey', version: '1' })
export class SiteSurveysController {
  constructor(
    private readonly surveys: SiteSurveysService,
    private readonly items: SurveyItemsService,
  ) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions('survey.edit')
  @ApiOperation({ summary: 'Start the site survey of a project (audited). One per project.' })
  @ApiCreatedResponse({ type: SurveyDto })
  @ApiConflictResponse({ description: 'survey_exists: the project has one; its id is in surveyId' })
  create(
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Body() body: CreateSurveyDto,
  ): Promise<SurveyDto> {
    return this.surveys.create(projectId, body);
  }

  @Get()
  @RequirePermissions('survey.read')
  @ApiOperation({ summary: 'The site survey with its measured areas and power sources' })
  @ApiOkResponse({ type: SurveyDto })
  @ApiNotFoundResponse({ description: 'project_not_found or site_survey_not_found' })
  get(@Param('projectId', new ParseUUIDPipe()) projectId: string): Promise<SurveyDto> {
    return this.surveys.get(projectId);
  }

  @Patch()
  @RequirePermissions('survey.edit')
  @ApiOperation({
    summary: 'Update the survey, or mark the visit done with status completed (audited)',
  })
  @ApiOkResponse({ type: SurveyDto })
  @ApiConflictResponse({ description: 'version_conflict: reload and retry' })
  update(
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Body() body: UpdateSurveyDto,
  ): Promise<SurveyDto> {
    return this.surveys.update(projectId, body);
  }

  @Delete()
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions('survey.edit')
  @ApiOperation({ summary: 'Delete the survey and everything on it (audited)' })
  @ApiNoContentResponse()
  remove(@Param('projectId', new ParseUUIDPipe()) projectId: string): Promise<void> {
    return this.surveys.remove(projectId);
  }

  @Post('areas')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions('survey.edit')
  @ApiOperation({ summary: 'Add a measured area: a bed, walkway, wall or tree (audited)' })
  @ApiCreatedResponse({ type: SurveyAreaDto })
  @ApiNotFoundResponse({ description: 'site_survey_not_found or media_not_found' })
  createArea(
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Body() body: CreateSurveyAreaDto,
  ): Promise<SurveyAreaDto> {
    return this.items.createArea(projectId, body);
  }

  @Patch('areas/:areaId')
  @RequirePermissions('survey.edit')
  @ApiOperation({ summary: 'Update a measured area (audited). Send null to clear a field.' })
  @ApiOkResponse({ type: SurveyAreaDto })
  @ApiConflictResponse({ description: 'version_conflict: reload and retry' })
  updateArea(
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Param('areaId', new ParseUUIDPipe()) areaId: string,
    @Body() body: UpdateSurveyAreaDto,
  ): Promise<SurveyAreaDto> {
    return this.items.updateArea(projectId, areaId, body);
  }

  @Delete('areas/:areaId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions('survey.edit')
  @ApiOperation({ summary: 'Remove a measured area (audited)' })
  @ApiNoContentResponse()
  removeArea(
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Param('areaId', new ParseUUIDPipe()) areaId: string,
  ): Promise<void> {
    return this.items.removeArea(projectId, areaId);
  }

  @Post('power-sources')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions('survey.edit')
  @ApiOperation({ summary: 'Add a power source: an outdoor outlet or the panel (audited)' })
  @ApiCreatedResponse({ type: PowerSourceDto })
  @ApiNotFoundResponse({ description: 'site_survey_not_found or media_not_found' })
  createPowerSource(
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Body() body: CreatePowerSourceDto,
  ): Promise<PowerSourceDto> {
    return this.items.createPowerSource(projectId, body);
  }

  @Patch('power-sources/:sourceId')
  @RequirePermissions('survey.edit')
  @ApiOperation({ summary: 'Update a power source (audited). Send null to clear a field.' })
  @ApiOkResponse({ type: PowerSourceDto })
  @ApiConflictResponse({ description: 'version_conflict: reload and retry' })
  updatePowerSource(
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Param('sourceId', new ParseUUIDPipe()) sourceId: string,
    @Body() body: UpdatePowerSourceDto,
  ): Promise<PowerSourceDto> {
    return this.items.updatePowerSource(projectId, sourceId, body);
  }

  @Delete('power-sources/:sourceId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions('survey.edit')
  @ApiOperation({ summary: 'Remove a power source (audited)' })
  @ApiNoContentResponse()
  removePowerSource(
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Param('sourceId', new ParseUUIDPipe()) sourceId: string,
  ): Promise<void> {
    return this.items.removePowerSource(projectId, sourceId);
  }
}
