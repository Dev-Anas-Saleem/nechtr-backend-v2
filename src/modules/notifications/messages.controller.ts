import { Controller, Get, Param, ParseUUIDPipe } from '@nestjs/common';
import { ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';

import { RequirePermissions } from '../authz/decorators.js';
import { MessageDto } from './messages.dto.js';
import { MessagesService } from './messages.service.js';

@ApiTags('messages')
@Controller({ path: 'messages', version: '1' })
export class MessagesController {
  constructor(private readonly messages: MessagesService) {}

  @Get(':messageId')
  @RequirePermissions('document.read')
  @ApiOperation({ summary: 'An email or text sent to a client, with whether it went out' })
  @ApiOkResponse({ type: MessageDto })
  @ApiNotFoundResponse({ description: 'message_not_found' })
  get(@Param('messageId', new ParseUUIDPipe()) messageId: string): Promise<MessageDto> {
    return this.messages.get(messageId);
  }
}
