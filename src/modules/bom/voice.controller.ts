import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import {
  ApiAcceptedResponse,
  ApiConflictResponse,
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';

import { AppError } from '../../common/errors/app-error.js';
import { RequirePermissions } from '../authz/decorators.js';
import {
  ApplyVoiceCaptureDto,
  CreateVoiceCaptureDto,
  VoiceAppliedDto,
  VoiceCaptureDto,
  VoiceCaptureRequestedDto,
} from './voice.dto.js';
import { VoiceService } from './voice.service.js';

@ApiTags('bom')
@Controller({ path: 'projects/:projectId/boms/:bomId/voice', version: '1' })
export class VoiceController {
  constructor(private readonly voice: VoiceService) {}

  @Post()
  @HttpCode(HttpStatus.ACCEPTED)
  @RequirePermissions('bom.edit')
  @ApiOperation({
    summary: 'Send a spoken parts list (the transcript) to be read and matched',
    description:
      'Returns 202 with the capture and its job. Follow GET /v1/jobs/{id} or GET the capture; ' +
      'when it is ready, confirm the items with POST .../apply.',
  })
  @ApiHeader({ name: 'Idempotency-Key', required: false, description: 'Retry-safe requests' })
  @ApiAcceptedResponse({ type: VoiceCaptureRequestedDto })
  request(
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Param('bomId', new ParseUUIDPipe()) bomId: string,
    @Body() body: CreateVoiceCaptureDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ): Promise<VoiceCaptureRequestedDto> {
    if (idempotencyKey !== undefined && !/^[\w.:-]{1,200}$/.test(idempotencyKey)) {
      throw AppError.badRequest(
        'invalid_idempotency_key',
        'Idempotency-Key must be 1 to 200 letters, digits or . : _ -',
      );
    }

    return this.voice.request(projectId, bomId, body, idempotencyKey);
  }

  @Get()
  @RequirePermissions('bom.read')
  @ApiOperation({ summary: "The BOM's spoken parts lists, newest first" })
  @ApiOkResponse({ type: [VoiceCaptureDto] })
  list(
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Param('bomId', new ParseUUIDPipe()) bomId: string,
  ): Promise<VoiceCaptureDto[]> {
    return this.voice.list(projectId, bomId);
  }

  @Get(':captureId')
  @RequirePermissions('bom.read')
  @ApiOperation({ summary: 'A spoken parts list with its items and catalog matches' })
  @ApiOkResponse({ type: VoiceCaptureDto })
  get(
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Param('bomId', new ParseUUIDPipe()) bomId: string,
    @Param('captureId', new ParseUUIDPipe()) captureId: string,
  ): Promise<VoiceCaptureDto> {
    return this.voice.get(projectId, bomId, captureId);
  }

  @Post(':captureId/apply')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('bom.edit')
  @ApiOperation({
    summary: 'Add the confirmed items to the BOM as voice lines (audited)',
    description:
      'Picking anything but a confident top match teaches the company a nickname for the words.',
  })
  @ApiOkResponse({ type: VoiceAppliedDto })
  @ApiConflictResponse({ description: 'voice_not_ready, voice_already_applied' })
  @ApiUnprocessableEntityResponse({
    description: 'voice_item_invalid, fixture_unavailable, accessory_unavailable',
  })
  apply(
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Param('bomId', new ParseUUIDPipe()) bomId: string,
    @Param('captureId', new ParseUUIDPipe()) captureId: string,
    @Body() body: ApplyVoiceCaptureDto,
  ): Promise<VoiceAppliedDto> {
    return this.voice.apply(projectId, bomId, captureId, body);
  }
}
