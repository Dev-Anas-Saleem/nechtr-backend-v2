import {
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiAcceptedResponse,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';

import { AppError } from '../../common/errors/app-error.js';
import { RequirePermissions } from '../authz/decorators.js';
import { RenderDto, RenderQueryDto, RenderRequestedDto } from './renders.dto.js';
import { RendersService } from './renders.service.js';

@ApiTags('rendering')
@Controller({ path: 'projects/:projectId', version: '1' })
export class RendersController {
  constructor(private readonly renders: RendersService) {}

  @Post('scenes/:sceneId/renders')
  @HttpCode(HttpStatus.ACCEPTED)
  @RequirePermissions('render.request')
  @ApiOperation({
    summary: 'Request a night render of the scene with its placed fixtures',
    description:
      'Returns 202 with the render and its job. Follow GET /v1/jobs/{id} or GET the render.',
  })
  @ApiHeader({ name: 'Idempotency-Key', required: false, description: 'Retry-safe requests' })
  @ApiAcceptedResponse({ type: RenderRequestedDto })
  @ApiForbiddenResponse({
    description:
      'permission_denied, or ai_permission_required: ask with the text in `permission`, then retry',
  })
  @ApiConflictResponse({ description: 'scene_has_no_photo or scene_has_no_fixtures' })
  request(
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Param('sceneId', new ParseUUIDPipe()) sceneId: string,
    @Headers('idempotency-key') idempotencyKey?: string,
  ): Promise<RenderRequestedDto> {
    if (idempotencyKey !== undefined && !/^[\w.:-]{1,200}$/.test(idempotencyKey)) {
      throw AppError.badRequest(
        'invalid_idempotency_key',
        'Idempotency-Key must be 1 to 200 letters, digits or . : _ -',
      );
    }

    return this.renders.request(projectId, sceneId, idempotencyKey);
  }

  @Get('renders')
  @RequirePermissions('project.read')
  @ApiOperation({ summary: 'Renders of a project, newest first' })
  @ApiOkResponse({ type: [RenderDto] })
  list(
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Query() query: RenderQueryDto,
  ): Promise<RenderDto[]> {
    return this.renders.list(projectId, query);
  }

  @Get('renders/:renderId')
  @RequirePermissions('project.read')
  @ApiOperation({ summary: 'One render, with a download URL once it has succeeded' })
  @ApiOkResponse({ type: RenderDto })
  get(
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Param('renderId', new ParseUUIDPipe()) renderId: string,
  ): Promise<RenderDto> {
    return this.renders.get(projectId, renderId);
  }
}
