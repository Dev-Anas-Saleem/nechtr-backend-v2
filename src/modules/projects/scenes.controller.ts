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
import { CreateSceneDto, SceneDto, UpdateSceneDto } from './scenes.dto.js';
import { ScenesService } from './scenes.service.js';

@ApiTags('projects')
@Controller({ path: 'projects/:projectId/scenes', version: '1' })
export class ScenesController {
  constructor(private readonly scenes: ScenesService) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions('project.edit')
  @ApiOperation({ summary: 'Add a scene (a view of the property) to a project (audited)' })
  @ApiCreatedResponse({ type: SceneDto })
  @ApiNotFoundResponse({ description: 'project_not_found' })
  create(
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Body() body: CreateSceneDto,
  ): Promise<SceneDto> {
    return this.scenes.create(projectId, body);
  }

  @Get()
  @RequirePermissions('project.read')
  @ApiOperation({ summary: 'Scenes of a project, in display order' })
  @ApiOkResponse({ type: [SceneDto] })
  list(@Param('projectId', new ParseUUIDPipe()) projectId: string): Promise<SceneDto[]> {
    return this.scenes.list(projectId);
  }

  @Get(':sceneId')
  @RequirePermissions('project.read')
  @ApiOperation({ summary: 'One scene' })
  @ApiOkResponse({ type: SceneDto })
  @ApiNotFoundResponse({ description: 'project_not_found or scene_not_found' })
  get(
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Param('sceneId', new ParseUUIDPipe()) sceneId: string,
  ): Promise<SceneDto> {
    return this.scenes.get(projectId, sceneId);
  }

  @Patch(':sceneId')
  @RequirePermissions('project.edit')
  @ApiOperation({ summary: 'Rename, reorder or annotate a scene (audited)' })
  @ApiOkResponse({ type: SceneDto })
  @ApiConflictResponse({ description: 'version_conflict: reload and retry' })
  update(
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Param('sceneId', new ParseUUIDPipe()) sceneId: string,
    @Body() body: UpdateSceneDto,
  ): Promise<SceneDto> {
    return this.scenes.update(projectId, sceneId, body);
  }

  @Delete(':sceneId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions('project.edit')
  @ApiOperation({ summary: 'Delete a scene (soft delete, audited)' })
  @ApiNoContentResponse()
  remove(
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Param('sceneId', new ParseUUIDPipe()) sceneId: string,
  ): Promise<void> {
    return this.scenes.remove(projectId, sceneId);
  }
}
