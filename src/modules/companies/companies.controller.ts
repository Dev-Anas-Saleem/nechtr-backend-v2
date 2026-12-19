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
import {
  CompanySettingsDto,
  CompleteLogoUploadDto,
  CreateLogoUploadDto,
  LogoUploadDto,
  UpdateCompanySettingsDto,
} from './company-settings.dto.js';
import { CompanySettingsService } from './company-settings.service.js';

@ApiTags('companies')
@Controller({ path: 'companies', version: '1' })
export class CompaniesController {
  constructor(
    private readonly companies: CompaniesService,
    private readonly settingsService: CompanySettingsService,
  ) {}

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

  @Get('current/settings')
  @RequirePermissions('company.read')
  @ApiOperation({
    summary: 'Pricing, terms, business hours, contact details and logo (defaults until saved)',
  })
  @ApiOkResponse({ type: CompanySettingsDto })
  settings(): Promise<CompanySettingsDto> {
    return this.settingsService.get();
  }

  @Patch('current/settings')
  @RequirePermissions('company.settings.edit')
  @ApiOperation({
    summary: 'Change pricing and presentation settings (audited). Send version 0 the first time.',
  })
  @ApiOkResponse({ type: CompanySettingsDto })
  @ApiConflictResponse({ description: 'version_conflict: reload and retry' })
  updateSettings(@Body() body: UpdateCompanySettingsDto): Promise<CompanySettingsDto> {
    return this.settingsService.update(body);
  }

  @Post('current/logo/uploads')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions('company.settings.edit')
  @ApiOperation({ summary: 'Start a logo upload (presigned PUT, PNG or JPEG up to 5 MB)' })
  @ApiCreatedResponse({ type: LogoUploadDto })
  createLogoUpload(@Body() body: CreateLogoUploadDto): Promise<LogoUploadDto> {
    return this.settingsService.createLogoUpload(body);
  }

  @Post('current/logo/complete')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('company.settings.edit')
  @ApiOperation({ summary: 'Use the uploaded file as the company logo (audited)' })
  @ApiOkResponse({ type: CompanySettingsDto })
  @ApiConflictResponse({ description: 'upload_missing: PUT the file first' })
  completeLogoUpload(@Body() body: CompleteLogoUploadDto): Promise<CompanySettingsDto> {
    return this.settingsService.completeLogoUpload(body);
  }

  @Get('current/members')
  @RequirePermissions('company.members.read')
  @ApiOperation({ summary: 'Members of the current company' })
  @ApiOkResponse({ type: [MemberDto] })
  members(): Promise<MemberDto[]> {
    return this.companies.listMembers();
  }
}
