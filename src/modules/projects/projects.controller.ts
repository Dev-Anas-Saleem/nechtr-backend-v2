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
  Query,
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
  CreateProjectDto,
  ProjectDto,
  ProjectPageDto,
  ProjectQueryDto,
  UpdateProjectDto,
} from './projects.dto.js';
import { ProjectsService } from './projects.service.js';

@ApiTags('projects')
@Controller({ path: 'projects', version: '1' })
export class ProjectsController {
  constructor(private readonly projects: ProjectsService) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions('project.edit')
  @ApiOperation({ summary: 'Create a project for a client property (audited)' })
  @ApiCreatedResponse({ type: ProjectDto })
  @ApiConflictResponse({ description: 'id_conflict: the client-made id is already used' })
  create(@Body() body: CreateProjectDto): Promise<ProjectDto> {
    return this.projects.create(body);
  }

  @Get()
  @RequirePermissions('project.read')
  @ApiOperation({ summary: 'Projects of the current company, newest first' })
  @ApiOkResponse({ type: ProjectPageDto })
  list(@Query() query: ProjectQueryDto): Promise<ProjectPageDto> {
    return this.projects.list(query);
  }

  @Get(':projectId')
  @RequirePermissions('project.read')
  @ApiOperation({ summary: 'One project' })
  @ApiOkResponse({ type: ProjectDto })
  @ApiNotFoundResponse({ description: 'project_not_found' })
  get(@Param('projectId', new ParseUUIDPipe()) projectId: string): Promise<ProjectDto> {
    return this.projects.get(projectId);
  }

  @Patch(':projectId')
  @RequirePermissions('project.edit')
  @ApiOperation({ summary: 'Update a project (audited). Send null to clear an optional field.' })
  @ApiOkResponse({ type: ProjectDto })
  @ApiConflictResponse({ description: 'version_conflict: reload and retry' })
  update(
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Body() body: UpdateProjectDto,
  ): Promise<ProjectDto> {
    return this.projects.update(projectId, body);
  }

  @Delete(':projectId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions('project.delete')
  @ApiOperation({ summary: 'Delete a project (soft delete, audited)' })
  @ApiNoContentResponse()
  remove(@Param('projectId', new ParseUUIDPipe()) projectId: string): Promise<void> {
    return this.projects.remove(projectId);
  }
}
