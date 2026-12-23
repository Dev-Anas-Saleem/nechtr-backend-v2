import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseEnumPipe,
  Post,
} from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';

import { AI_FEATURES, type AiFeature } from '../../database/schema/index.js';
import { Authenticated } from '../authz/decorators.js';
import { AiPermissionDto, AllowAiDto } from './ai-permissions.dto.js';
import { AiPermissionsService } from './ai-permissions.service.js';

const featurePipe = new ParseEnumPipe(
  Object.fromEntries(AI_FEATURES.map((feature) => [feature, feature])),
);

/** Your own permissions for outside AI services. Needs no company: it is about the person. */
@ApiTags('identity')
@Controller({ path: 'me/ai-permissions', version: '1' })
export class AiPermissionsController {
  constructor(private readonly permissions: AiPermissionsService) {}

  @Get()
  @Authenticated()
  @ApiOperation({
    summary: 'What each AI feature sends to outside services, and whether you allowed it',
  })
  @ApiOkResponse({ type: [AiPermissionDto] })
  list(): Promise<AiPermissionDto[]> {
    return this.permissions.list();
  }

  @Post(':feature/allow')
  @HttpCode(HttpStatus.OK)
  @Authenticated()
  @ApiOperation({
    summary: 'Allow one feature, after showing the person what is sent and to whom',
    description: 'Call it only when the person taps Allow. Never pre-select or allow for them.',
  })
  @ApiParam({ name: 'feature', enum: AI_FEATURES })
  @ApiOkResponse({ type: AiPermissionDto })
  @ApiConflictResponse({
    description: 'ai_disclosure_changed: show the text in `permission` and ask again',
  })
  @ApiNotFoundResponse({ description: 'ai_feature_not_found: it sends nothing out at the moment' })
  allow(
    @Param('feature', featurePipe) feature: AiFeature,
    @Body() body: AllowAiDto,
  ): Promise<AiPermissionDto> {
    return this.permissions.allow(feature, body.disclosureVersion);
  }

  @Post(':feature/withdraw')
  @HttpCode(HttpStatus.OK)
  @Authenticated()
  @ApiOperation({ summary: 'Take a permission back. Finished renders and videos stay.' })
  @ApiParam({ name: 'feature', enum: AI_FEATURES })
  @ApiOkResponse({ type: AiPermissionDto })
  @ApiNotFoundResponse({ description: 'ai_feature_not_found: it sends nothing out at the moment' })
  withdraw(@Param('feature', featurePipe) feature: AiFeature): Promise<AiPermissionDto> {
    return this.permissions.withdraw(feature);
  }
}
