import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProperty,
  ApiPropertyOptional,
  ApiTags,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';

import { RequirePermissions } from '../authz/decorators.js';
import {
  ConvertLeadDto,
  CreateLeadDto,
  LeadDto,
  LeadPageDto,
  LeadPipelineDto,
  LeadQueryDto,
  UpdateLeadDto,
} from './leads.dto.js';
import { LeadsService } from './leads.service.js';

class ConvertedLeadDto {
  @ApiProperty({ type: LeadDto })
  lead: LeadDto;

  @ApiProperty({ format: 'uuid' })
  customerId: string;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  propertyId: string | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  projectId: string | null;
}

@ApiTags('leads')
@Controller({ path: 'leads', version: '1' })
export class LeadsController {
  constructor(private readonly leads: LeadsService) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions('lead.edit')
  @ApiOperation({ summary: 'Add a lead by hand: a call, a referral, a card from a home show' })
  @ApiCreatedResponse({ type: LeadDto })
  @ApiConflictResponse({ description: 'id_conflict: the client-made id is already used' })
  @ApiUnprocessableEntityResponse({ description: 'not_a_member: the owner is not on the team' })
  create(@Body() body: CreateLeadDto): Promise<LeadDto> {
    return this.leads.create(body);
  }

  @Get()
  @RequirePermissions('lead.read')
  @ApiOperation({ summary: 'Leads, newest first, by status, owner, source or search' })
  @ApiOkResponse({ type: LeadPageDto })
  list(@Query() query: LeadQueryDto): Promise<LeadPageDto> {
    return this.leads.list(query);
  }

  @Get('pipeline')
  @RequirePermissions('lead.read')
  @ApiOperation({ summary: 'How many leads are in each status (the pipeline board)' })
  @ApiOkResponse({ type: LeadPipelineDto })
  pipeline(): Promise<LeadPipelineDto> {
    return this.leads.pipeline();
  }

  @Get(':leadId')
  @RequirePermissions('lead.read')
  @ApiOperation({ summary: 'One lead. Its appointments: GET /v1/appointments?leadId=...' })
  @ApiOkResponse({ type: LeadDto })
  @ApiNotFoundResponse({ description: 'lead_not_found' })
  get(@Param('leadId', new ParseUUIDPipe()) leadId: string): Promise<LeadDto> {
    return this.leads.get(leadId);
  }

  @Patch(':leadId')
  @RequirePermissions('lead.edit')
  @ApiOperation({
    summary: 'Update a lead or move it along: new, contacted, booked, lost (audited)',
  })
  @ApiOkResponse({ type: LeadDto })
  @ApiConflictResponse({ description: 'version_conflict, lead_converted' })
  update(
    @Param('leadId', new ParseUUIDPipe()) leadId: string,
    @Body() body: UpdateLeadDto,
  ): Promise<LeadDto> {
    return this.leads.update(leadId, body);
  }

  @Post(':leadId/convert')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('lead.edit', 'customer.edit')
  @ApiOperation({
    summary: 'Turn the lead into a client, a property and a project, in one step (audited)',
    description:
      'Send customerId (and propertyId) to attach the lead to a client you already have. The project starts in the design stage unless you choose another; making it needs project.edit.',
  })
  @ApiOkResponse({ type: ConvertedLeadDto })
  @ApiConflictResponse({ description: 'version_conflict, lead_already_converted' })
  @ApiUnprocessableEntityResponse({ description: 'property_not_of_customer' })
  @ApiForbiddenResponse({ description: 'forbidden: making the project needs project.edit' })
  convert(
    @Param('leadId', new ParseUUIDPipe()) leadId: string,
    @Body() body: ConvertLeadDto,
  ): Promise<ConvertedLeadDto> {
    return this.leads.convert(leadId, body);
  }

  @Delete(':leadId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions('lead.delete')
  @ApiOperation({ summary: 'Delete a lead (soft delete, audited)' })
  @ApiNoContentResponse()
  remove(@Param('leadId', new ParseUUIDPipe()) leadId: string): Promise<void> {
    return this.leads.remove(leadId);
  }
}
