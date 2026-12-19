import {
  Body,
  Controller,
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
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';

import { RequirePermissions } from '../authz/decorators.js';
import { ClientLinkDto, DocumentSentDto, SendDocumentDto } from './client-links.dto.js';
import { ClientLinksService } from './client-links.service.js';

@ApiTags('client links')
@Controller({ version: '1' })
export class ClientLinksController {
  constructor(private readonly links: ClientLinksService) {}

  @Post('documents/:documentId/send')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions('document.send')
  @ApiOperation({
    summary: 'Send a ready document to the client by email or text, through a secure link',
    description:
      'Creates a link that works without signing in until it expires or is revoked, and queues the message. With channel "link", only makes the link.',
  })
  @ApiCreatedResponse({ type: DocumentSentDto })
  @ApiConflictResponse({ description: 'document_not_ready' })
  @ApiUnprocessableEntityResponse({
    description: 'recipient_missing, invalid_email, invalid_phone',
  })
  send(
    @Param('documentId', new ParseUUIDPipe()) documentId: string,
    @Body() body: SendDocumentDto,
  ): Promise<DocumentSentDto> {
    return this.links.sendDocument(documentId, body);
  }

  @Get('documents/:documentId/links')
  @RequirePermissions('document.read')
  @ApiOperation({ summary: "A document's links, with how often and when the client opened them" })
  @ApiOkResponse({ type: [ClientLinkDto] })
  list(@Param('documentId', new ParseUUIDPipe()) documentId: string): Promise<ClientLinkDto[]> {
    return this.links.listForDocument(documentId);
  }

  @Post('client-links/:linkId/revoke')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('document.send')
  @ApiOperation({ summary: 'Turn a link off now (audited)' })
  @ApiOkResponse({ type: ClientLinkDto })
  @ApiNotFoundResponse({ description: 'client_link_not_found' })
  revoke(@Param('linkId', new ParseUUIDPipe()) linkId: string): Promise<ClientLinkDto> {
    return this.links.revoke(linkId);
  }
}
