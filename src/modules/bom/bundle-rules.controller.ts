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
} from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';

import { RequirePermissions, RequirePlatformRoles } from '../authz/decorators.js';
import {
  AccessoryLineDto,
  BundlePreviewRequestDto,
  BundleRuleDto,
  CreateBundleRuleDto,
  UpdateBundleRuleDto,
} from './bundle-rules.dto.js';
import { BundleRulesService } from './bundle-rules.service.js';

const INVALID_RULE =
  'fixture_unavailable, accessory_unavailable, rule_target_ambiguous, group_size_required, ' +
  'accessory_has_no_capacity';

@ApiTags('bom')
@Controller({ path: 'bom', version: '1' })
export class BundleRulesController {
  constructor(private readonly rules: BundleRulesService) {}

  @Get('bundle-rules')
  @RequirePermissions('bom.read')
  @ApiOperation({ summary: "Nechtr's default bundle rules and the company's own" })
  @ApiOkResponse({ type: [BundleRuleDto] })
  list(): Promise<BundleRuleDto[]> {
    return this.rules.list();
  }

  @Post('bundle-rules')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions('company.settings.edit')
  @ApiOperation({
    summary: 'Add a company bundle rule, or replace a Nechtr default (audited)',
  })
  @ApiCreatedResponse({ type: BundleRuleDto })
  @ApiConflictResponse({ description: 'default_already_replaced' })
  @ApiUnprocessableEntityResponse({ description: `${INVALID_RULE}, rule_not_replaceable` })
  create(@Body() body: CreateBundleRuleDto): Promise<BundleRuleDto> {
    return this.rules.create(body);
  }

  @Patch('bundle-rules/:ruleId')
  @RequirePermissions('company.settings.edit')
  @ApiOperation({ summary: 'Change a company bundle rule (audited)' })
  @ApiOkResponse({ type: BundleRuleDto })
  @ApiForbiddenResponse({ description: 'default_rule_read_only' })
  @ApiConflictResponse({ description: 'version_conflict: reload and retry' })
  @ApiUnprocessableEntityResponse({ description: INVALID_RULE })
  update(
    @Param('ruleId', new ParseUUIDPipe()) ruleId: string,
    @Body() body: UpdateBundleRuleDto,
  ): Promise<BundleRuleDto> {
    return this.rules.update(ruleId, body);
  }

  @Delete('bundle-rules/:ruleId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions('company.settings.edit')
  @ApiOperation({ summary: 'Delete a company bundle rule (audited)' })
  @ApiNoContentResponse()
  @ApiForbiddenResponse({ description: 'default_rule_read_only' })
  remove(@Param('ruleId', new ParseUUIDPipe()) ruleId: string): Promise<void> {
    return this.rules.remove(ruleId);
  }

  @Post('bundle-preview')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('bom.read')
  @ApiOperation({ summary: "The accessories the company's rules add for a list of fixtures" })
  @ApiOkResponse({ type: [AccessoryLineDto] })
  @ApiUnprocessableEntityResponse({ description: 'fixture_unavailable' })
  preview(@Body() body: BundlePreviewRequestDto): Promise<AccessoryLineDto[]> {
    return this.rules.preview(body);
  }
}

/** Nechtr's default bundle rules, for staff. Defaults are retired with `active: false`. */
@ApiTags('admin')
@Controller({ path: 'admin/bundle-rules', version: '1' })
export class BundleRulesAdminController {
  constructor(private readonly rules: BundleRulesService) {}

  @Get()
  @RequirePlatformRoles('super_admin', 'catalog_editor')
  @ApiOperation({ summary: 'Admin: the default bundle rules' })
  @ApiOkResponse({ type: [BundleRuleDto] })
  list(): Promise<BundleRuleDto[]> {
    return this.rules.listDefaults();
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @RequirePlatformRoles('super_admin', 'catalog_editor')
  @ApiOperation({ summary: 'Admin: add a default bundle rule (audited)' })
  @ApiCreatedResponse({ type: BundleRuleDto })
  @ApiUnprocessableEntityResponse({ description: INVALID_RULE })
  create(@Body() body: CreateBundleRuleDto): Promise<BundleRuleDto> {
    return this.rules.createDefault(body);
  }

  @Patch(':ruleId')
  @RequirePlatformRoles('super_admin', 'catalog_editor')
  @ApiOperation({ summary: 'Admin: change or retire a default bundle rule (audited)' })
  @ApiOkResponse({ type: BundleRuleDto })
  @ApiUnprocessableEntityResponse({ description: INVALID_RULE })
  update(
    @Param('ruleId', new ParseUUIDPipe()) ruleId: string,
    @Body() body: UpdateBundleRuleDto,
  ): Promise<BundleRuleDto> {
    return this.rules.updateDefault(ruleId, body);
  }
}
