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
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';

import { AppError } from '../../common/errors/app-error.js';
import { RequirePermissions } from '../authz/decorators.js';
import { CreateDocumentDto, DocumentDto, DocumentRequestedDto } from './documents.dto.js';
import { DocumentsService } from './documents.service.js';

@ApiTags('documents')
@Controller({ version: '1' })
export class DocumentsController {
  constructor(private readonly documents: DocumentsService) {}

  @Post('projects/:projectId/documents')
  @HttpCode(HttpStatus.ACCEPTED)
  @RequirePermissions('document.create')
  @ApiOperation({
    summary: 'Make a branded PDF of the project (audited)',
    description: 'Returns 202 with the document and its job. Follow GET /v1/documents/{id}.',
  })
  @ApiHeader({ name: 'Idempotency-Key', required: false, description: 'Retry-safe requests' })
  @ApiAcceptedResponse({ type: DocumentRequestedDto })
  @ApiNotFoundResponse({ description: 'project_not_found' })
  create(
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Body() body: CreateDocumentDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ): Promise<DocumentRequestedDto> {
    if (idempotencyKey !== undefined && !/^[\w.:-]{1,200}$/.test(idempotencyKey)) {
      throw AppError.badRequest(
        'invalid_idempotency_key',
        'Idempotency-Key must be 1 to 200 letters, digits or . : _ -',
      );
    }

    return this.documents.create(projectId, body, idempotencyKey);
  }

  @Get('projects/:projectId/documents')
  @RequirePermissions('document.read')
  @ApiOperation({ summary: 'Documents of a project, newest first' })
  @ApiOkResponse({ type: [DocumentDto] })
  list(@Param('projectId', new ParseUUIDPipe()) projectId: string): Promise<DocumentDto[]> {
    return this.documents.listForProject(projectId);
  }

  @Get('documents/:documentId')
  @RequirePermissions('document.read')
  @ApiOperation({ summary: 'One document, with a download link once ready' })
  @ApiOkResponse({ type: DocumentDto })
  @ApiNotFoundResponse({ description: 'document_not_found' })
  get(@Param('documentId', new ParseUUIDPipe()) documentId: string): Promise<DocumentDto> {
    return this.documents.get(documentId);
  }
}
