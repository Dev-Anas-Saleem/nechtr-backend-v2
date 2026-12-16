import { Body, Controller, Get, HttpCode, HttpStatus, Patch, Post } from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';

import { Authenticated, RequirePermissions } from '../authz/decorators.js';
import { CompanyDto, CreateCompanyDto, MemberDto, UpdateCompanyDto } from './companies.dto.js';
import { CompaniesService } from './companies.service.js';

@ApiTags('companies')
@Controller({ path: 'companies', version: '1' })
export class CompaniesController {
  constructor(private readonly companies: CompaniesService) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @Authenticated()
  @ApiOperation({ summary: 'Create a company; the caller becomes its owner' })
  @ApiCreatedResponse({ type: CompanyDto })
  create(@Body() body: CreateCompanyDto): Promise<CompanyDto> {
    return this.companies.create(body.name);
  }

  @Get('current')
  @RequirePermissions('company.read')
  @ApiOperation({ summary: 'The company chosen by X-Company-Id' })
  @ApiOkResponse({ type: CompanyDto })
  current(): Promise<CompanyDto> {
    return this.companies.getCurrent();
  }

  @Patch('current')
  @RequirePermissions('company.settings.edit')
  @ApiOperation({ summary: 'Update company name, settings or branding (audited)' })
  @ApiOkResponse({ type: CompanyDto })
  @ApiConflictResponse({ description: 'version_conflict: reload and retry' })
  update(@Body() body: UpdateCompanyDto): Promise<CompanyDto> {
    return this.companies.updateCurrent(body);
  }

  @Get('current/members')
  @RequirePermissions('company.members.read')
  @ApiOperation({ summary: 'Members of the current company' })
  @ApiOkResponse({ type: [MemberDto] })
  members(): Promise<MemberDto[]> {
    return this.companies.listMembers();
  }
}
