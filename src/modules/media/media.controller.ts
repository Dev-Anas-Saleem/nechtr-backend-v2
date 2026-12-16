import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
} from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';

import { RequirePermissions } from '../authz/decorators.js';
import { SceneDto } from '../projects/scenes.dto.js';
import { CreateUploadDto, MediaDto, SetScenePhotoDto, UploadDto } from './media.dto.js';
import { MediaService } from './media.service.js';

@ApiTags('media')
@Controller({ path: 'projects/:projectId', version: '1' })
export class MediaController {
  constructor(private readonly media: MediaService) {}

  @Post('media/uploads')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions('project.edit')
  @ApiOperation({
    summary: 'Start a site photo upload',
    description:
      'Returns a presigned URL. PUT the bytes there with the given headers, then call complete.',
  })
  @ApiCreatedResponse({ type: UploadDto })
  createUpload(
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Body() body: CreateUploadDto,
  ): Promise<UploadDto> {
    return this.media.createUpload(projectId, body);
  }

  @Post('media/:mediaId/complete')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('project.edit')
  @ApiOperation({ summary: 'Confirm an upload after the PUT succeeded (audited)' })
  @ApiOkResponse({ type: MediaDto })
  @ApiConflictResponse({ description: 'upload_missing: the PUT has not arrived yet' })
  @ApiUnprocessableEntityResponse({ description: 'upload_rejected: wrong type or too large' })
  complete(
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Param('mediaId', new ParseUUIDPipe()) mediaId: string,
  ): Promise<MediaDto> {
    return this.media.complete(projectId, mediaId);
  }

  @Get('media')
  @RequirePermissions('project.read')
  @ApiOperation({ summary: 'Uploaded files of a project, with download URLs' })
  @ApiOkResponse({ type: [MediaDto] })
  list(@Param('projectId', new ParseUUIDPipe()) projectId: string): Promise<MediaDto[]> {
    return this.media.list(projectId);
  }

  @Get('media/:mediaId')
  @RequirePermissions('project.read')
  @ApiOperation({ summary: 'One file, with a fresh download URL when ready' })
  @ApiOkResponse({ type: MediaDto })
  get(
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Param('mediaId', new ParseUUIDPipe()) mediaId: string,
  ): Promise<MediaDto> {
    return this.media.get(projectId, mediaId);
  }

  @Put('scenes/:sceneId/photo')
  @RequirePermissions('project.edit')
  @ApiOperation({ summary: 'Choose or clear the site photo of a scene (audited)' })
  @ApiOkResponse({ type: SceneDto })
  @ApiConflictResponse({ description: 'version_conflict or media_not_usable' })
  setScenePhoto(
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Param('sceneId', new ParseUUIDPipe()) sceneId: string,
    @Body() body: SetScenePhotoDto,
  ): Promise<SceneDto> {
    return this.media.setScenePhoto(projectId, sceneId, body);
  }
}
