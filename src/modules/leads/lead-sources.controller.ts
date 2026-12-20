import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';

import { RequirePermissions } from '../authz/decorators.js';
import { LeadSourcesService } from './lead-sources.service.js';
import { CreateLeadSourceDto, LeadSourceDto, UpdateLeadSourceDto } from './leads.dto.js';

@ApiTags('leads')
@Controller({ path: 'lead-sources', version: '1' })
export class LeadSourcesController {
  constructor(private readonly sources: LeadSourcesService) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions('company.settings.edit')
  @ApiOperation({
    summary: 'Add a lead source, optionally with a public form address for the website',
  })
  @ApiCreatedResponse({ type: LeadSourceDto })
  create(@Body() body: CreateLeadSourceDto): Promise<LeadSourceDto> {
    return this.sources.create(body);
  }

  @Get()
  @RequirePermissions('lead.read')
  @ApiOperation({ summary: 'Lead sources, oldest first' })
  @ApiOkResponse({ type: [LeadSourceDto] })
  list(): Promise<LeadSourceDto[]> {
    return this.sources.list();
  }

  @Patch(':sourceId')
  @RequirePermissions('company.settings.edit')
  @ApiOperation({ summary: 'Rename, change the owner or thank-you page, or turn a source off' })
  @ApiOkResponse({ type: LeadSourceDto })
  @ApiConflictResponse({ description: 'version_conflict' })
  update(
    @Param('sourceId', new ParseUUIDPipe()) sourceId: string,
    @Body() body: UpdateLeadSourceDto,
  ): Promise<LeadSourceDto> {
    return this.sources.update(sourceId, body);
  }

  @Post(':sourceId/rotate-form-key')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('company.settings.edit')
  @ApiOperation({ summary: 'Give the form a new address; the old one stops working (spam)' })
  @ApiOkResponse({ type: LeadSourceDto })
  rotate(@Param('sourceId', new ParseUUIDPipe()) sourceId: string): Promise<LeadSourceDto> {
    return this.sources.rotateFormKey(sourceId);
  }
}
