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
  Query,
} from '@nestjs/common';
import {
  ApiAcceptedResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';

import { AppError } from '../../common/errors/app-error.js';
import { RequirePermissions } from '../authz/decorators.js';
import { VideoPresentersService } from './video-presenters.service.js';
import {
  CreatePresenterDto,
  CreateVideoDto,
  PresenterDto,
  ScriptPreviewDto,
  ScriptQueryDto,
  UpdatePresenterDto,
  VideoDto,
  VideoRequestedDto,
} from './videos.dto.js';
import { VideosService } from './videos.service.js';

@ApiTags('videos')
@Controller({ path: 'projects/:projectId/videos', version: '1' })
export class VideosController {
  constructor(private readonly videos: VideosService) {}

  @Post()
  @HttpCode(HttpStatus.ACCEPTED)
  @RequirePermissions('video.request')
  @ApiOperation({
    summary: 'Make a design video from a finished night render',
    description:
      'motion: a short clip (Replicate). presenter: your AI avatar presenting the design (HeyGen). Returns 202 with the video and its job; you get a notification when it is done.',
  })
  @ApiHeader({ name: 'Idempotency-Key', required: false, description: 'Retry-safe requests' })
  @ApiAcceptedResponse({ type: VideoRequestedDto })
  @ApiForbiddenResponse({
    description:
      'permission_denied, or ai_permission_required: ask with the text in `permission`, then retry',
  })
  @ApiConflictResponse({
    description:
      'render_not_ready, presenter_required, presenter_permission_required or style_not_supported',
  })
  request(
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Body() body: CreateVideoDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ): Promise<VideoRequestedDto> {
    if (idempotencyKey !== undefined && !/^[\w.:-]{1,200}$/.test(idempotencyKey)) {
      throw AppError.badRequest(
        'invalid_idempotency_key',
        'Idempotency-Key must be 1 to 200 letters, digits or . : _ -',
      );
    }

    return this.videos.request(projectId, body, idempotencyKey);
  }

  @Get('script')
  @RequirePermissions('video.request')
  @ApiOperation({ summary: 'The default words for a presenter video, to edit before asking' })
  @ApiOkResponse({ type: ScriptPreviewDto })
  previewScript(
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Query() query: ScriptQueryDto,
  ): Promise<ScriptPreviewDto> {
    return this.videos.previewScript(projectId, query);
  }

  @Get()
  @RequirePermissions('project.read')
  @ApiOperation({ summary: 'Design videos of a project, newest first' })
  @ApiQuery({ name: 'renderId', required: false, description: 'Only videos of this render' })
  @ApiOkResponse({ type: [VideoDto] })
  list(
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Query('renderId', new ParseUUIDPipe({ optional: true })) renderId?: string,
  ): Promise<VideoDto[]> {
    return this.videos.list(projectId, renderId);
  }

  @Get(':videoId')
  @RequirePermissions('project.read')
  @ApiOperation({ summary: 'One design video, with a download URL once it has succeeded' })
  @ApiOkResponse({ type: VideoDto })
  get(
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Param('videoId', new ParseUUIDPipe()) videoId: string,
  ): Promise<VideoDto> {
    return this.videos.get(projectId, videoId);
  }
}

@ApiTags('videos')
@Controller({ path: 'video-presenters', version: '1' })
export class VideoPresentersController {
  constructor(private readonly presenters: VideoPresentersService) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions('company.settings.edit')
  @ApiOperation({
    summary: 'Add an AI avatar for presentation videos (its HeyGen avatar and voice ids)',
  })
  @ApiCreatedResponse({ type: PresenterDto })
  @ApiConflictResponse({ description: 'presenter_exists: the member already has one' })
  create(@Body() body: CreatePresenterDto): Promise<PresenterDto> {
    return this.presenters.create(body);
  }

  @Get()
  @RequirePermissions('company.read')
  @ApiOperation({ summary: 'The company’s AI avatars, oldest first' })
  @ApiOkResponse({ type: [PresenterDto] })
  list(): Promise<PresenterDto[]> {
    return this.presenters.list();
  }

  @Patch(':presenterId')
  @RequirePermissions('company.settings.edit')
  @ApiOperation({ summary: 'Rename an avatar, change its HeyGen ids or who it is of' })
  @ApiOkResponse({ type: PresenterDto })
  @ApiConflictResponse({ description: 'version_conflict or presenter_exists' })
  update(
    @Param('presenterId', new ParseUUIDPipe()) presenterId: string,
    @Body() body: UpdatePresenterDto,
  ): Promise<PresenterDto> {
    return this.presenters.update(presenterId, body);
  }

  @Delete(':presenterId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions('company.settings.edit')
  @ApiOperation({ summary: 'Archive an avatar; videos already made keep its name' })
  @ApiNoContentResponse()
  archive(@Param('presenterId', new ParseUUIDPipe()) presenterId: string): Promise<void> {
    return this.presenters.archive(presenterId);
  }
}
