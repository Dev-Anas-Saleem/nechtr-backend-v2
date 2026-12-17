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
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';

import { RequirePermissions } from '../authz/decorators.js';
import { CreatePlacementDto, PlacementDto, UpdatePlacementDto } from './placements.dto.js';
import { PlacementsService } from './placements.service.js';

@ApiTags('design')
@Controller({ path: 'projects/:projectId/scenes/:sceneId/placements', version: '1' })
export class PlacementsController {
  constructor(private readonly placements: PlacementsService) {}

  @Get()
  @RequirePermissions('project.read')
  @ApiOperation({ summary: 'Fixtures placed on a scene photo' })
  @ApiOkResponse({ type: [PlacementDto] })
  list(
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Param('sceneId', new ParseUUIDPipe()) sceneId: string,
  ): Promise<PlacementDto[]> {
    return this.placements.list(projectId, sceneId);
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions('project.edit')
  @ApiOperation({ summary: 'Place a catalog fixture on the scene photo (audited)' })
  @ApiCreatedResponse({ type: PlacementDto })
  @ApiConflictResponse({ description: 'scene_has_no_photo' })
  @ApiUnprocessableEntityResponse({ description: 'fixture_unavailable' })
  create(
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Param('sceneId', new ParseUUIDPipe()) sceneId: string,
    @Body() body: CreatePlacementDto,
  ): Promise<PlacementDto> {
    return this.placements.create(projectId, sceneId, body);
  }

  @Patch(':placementId')
  @RequirePermissions('project.edit')
  @ApiOperation({ summary: 'Move, aim, dim, relabel or swap a placed fixture (audited)' })
  @ApiOkResponse({ type: PlacementDto })
  @ApiConflictResponse({ description: 'version_conflict: reload and retry' })
  update(
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Param('sceneId', new ParseUUIDPipe()) sceneId: string,
    @Param('placementId', new ParseUUIDPipe()) placementId: string,
    @Body() body: UpdatePlacementDto,
  ): Promise<PlacementDto> {
    return this.placements.update(projectId, sceneId, placementId, body);
  }

  @Delete(':placementId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions('project.edit')
  @ApiOperation({ summary: 'Remove a placed fixture (audited)' })
  @ApiNoContentResponse()
  remove(
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Param('sceneId', new ParseUUIDPipe()) sceneId: string,
    @Param('placementId', new ParseUUIDPipe()) placementId: string,
  ): Promise<void> {
    return this.placements.remove(projectId, sceneId, placementId);
  }
}
