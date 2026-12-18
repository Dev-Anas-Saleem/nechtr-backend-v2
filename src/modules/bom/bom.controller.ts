import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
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
import { CreateNicknameDto, MatchRequestDto, NicknameDto, PhraseMatchesDto } from './bom.dto.js';
import { MatchingService } from './matching.service.js';
import { NicknamesService } from './nicknames.service.js';

@ApiTags('bom')
@Controller({ path: 'bom', version: '1' })
export class BomController {
  constructor(
    private readonly nicknames: NicknamesService,
    private readonly matching: MatchingService,
  ) {}

  @Get('nicknames')
  @RequirePermissions('bom.read')
  @ApiOperation({ summary: "The company's own names for catalog fixtures" })
  @ApiOkResponse({ type: [NicknameDto] })
  listNicknames(): Promise<NicknameDto[]> {
    return this.nicknames.list();
  }

  @Post('nicknames')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions('bom.edit')
  @ApiOperation({ summary: 'Teach a nickname for a catalog fixture (audited)' })
  @ApiCreatedResponse({ type: NicknameDto })
  @ApiConflictResponse({ description: 'nickname_exists: the phrase already names a fixture' })
  @ApiUnprocessableEntityResponse({ description: 'fixture_unavailable, phrase_empty' })
  createNickname(@Body() body: CreateNicknameDto): Promise<NicknameDto> {
    return this.nicknames.create(body);
  }

  @Delete('nicknames/:nicknameId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions('bom.edit')
  @ApiOperation({ summary: 'Forget a nickname (audited)' })
  @ApiNoContentResponse()
  removeNickname(@Param('nicknameId', new ParseUUIDPipe()) nicknameId: string): Promise<void> {
    return this.nicknames.remove(nicknameId);
  }

  @Post('match')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('bom.read')
  @ApiOperation({
    summary: 'Match parts-list phrases to catalog fixtures',
    description:
      "Checks the company's nicknames, then catalog aliases and model numbers, then words, " +
      'fixture type and specs (4w, 2700k, 60deg). Up to three matches per phrase.',
  })
  @ApiOkResponse({ type: [PhraseMatchesDto] })
  match(@Body() body: MatchRequestDto): Promise<PhraseMatchesDto[]> {
    return this.matching.match(body.phrases);
  }
}
