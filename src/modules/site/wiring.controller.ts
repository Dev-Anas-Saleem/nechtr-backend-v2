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
  CreateTransformerDto,
  CreateWireRunDto,
  TransformerDto,
  UpdateTransformerDto,
  UpdateWireRunDto,
  WireRunDto,
} from './wiring.dto.js';
import { WiringService } from './wiring.service.js';

@ApiTags('site survey')
@Controller({ path: 'projects/:projectId/survey', version: '1' })
export class WiringController {
  constructor(private readonly wiring: WiringService) {}

  @Post('transformers')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions('survey.edit')
  @ApiOperation({ summary: 'Add a transformer, usually a catalog model (audited)' })
  @ApiCreatedResponse({ type: TransformerDto })
  @ApiNotFoundResponse({ description: 'site_survey_not_found or power_source_not_found' })
  @ApiUnprocessableEntityResponse({
    description: 'not_a_transformer, capacity_required or accessory_unavailable',
  })
  createTransformer(
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Body() body: CreateTransformerDto,
  ): Promise<TransformerDto> {
    return this.wiring.createTransformer(projectId, body);
  }

  @Patch('transformers/:transformerId')
  @RequirePermissions('survey.edit')
  @ApiOperation({
    summary: 'Update a transformer (audited). A new catalog model brings its capacity and taps.',
  })
  @ApiOkResponse({ type: TransformerDto })
  @ApiConflictResponse({ description: 'version_conflict: reload and retry' })
  updateTransformer(
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Param('transformerId', new ParseUUIDPipe()) transformerId: string,
    @Body() body: UpdateTransformerDto,
  ): Promise<TransformerDto> {
    return this.wiring.updateTransformer(projectId, transformerId, body);
  }

  @Delete('transformers/:transformerId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions('survey.edit')
  @ApiOperation({ summary: 'Remove a transformer with no runs on it (audited)' })
  @ApiNoContentResponse()
  @ApiConflictResponse({ description: 'transformer_has_runs' })
  removeTransformer(
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Param('transformerId', new ParseUUIDPipe()) transformerId: string,
  ): Promise<void> {
    return this.wiring.removeTransformer(projectId, transformerId);
  }

  @Post('wire-runs')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions('survey.edit')
  @ApiOperation({
    summary: 'Add a wire run from a transformer, with its fixtures in order (audited)',
  })
  @ApiCreatedResponse({ type: WireRunDto })
  @ApiNotFoundResponse({ description: 'site_survey_not_found or transformer_not_found' })
  @ApiUnprocessableEntityResponse({ description: 'tap_not_on_transformer or fixture_unavailable' })
  createRun(
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Body() body: CreateWireRunDto,
  ): Promise<WireRunDto> {
    return this.wiring.createRun(projectId, body);
  }

  @Patch('wire-runs/:runId')
  @RequirePermissions('survey.edit')
  @ApiOperation({
    summary: 'Update a wire run (audited). Sending fixtures replaces the whole list.',
  })
  @ApiOkResponse({ type: WireRunDto })
  @ApiConflictResponse({ description: 'version_conflict: reload and retry' })
  updateRun(
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Param('runId', new ParseUUIDPipe()) runId: string,
    @Body() body: UpdateWireRunDto,
  ): Promise<WireRunDto> {
    return this.wiring.updateRun(projectId, runId, body);
  }

  @Delete('wire-runs/:runId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions('survey.edit')
  @ApiOperation({ summary: 'Remove a wire run (audited)' })
  @ApiNoContentResponse()
  removeRun(
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Param('runId', new ParseUUIDPipe()) runId: string,
  ): Promise<void> {
    return this.wiring.removeRun(projectId, runId);
  }
}
