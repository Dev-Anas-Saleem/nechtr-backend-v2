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
  Query,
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
import {
  AssetDetailDto,
  AssetDto,
  AssetQueryDto,
  AssetRegisterBuildDto,
  CreateAssetDto,
  CreateWarrantyClaimDto,
  DecideWarrantyClaimDto,
  ExpiringWarrantiesQueryDto,
  ExpiringWarrantyDto,
  RemoveAssetDto,
  ReplaceAssetDto,
  ResolveWarrantyClaimDto,
  SubmitWarrantyClaimDto,
  UpdateAssetDto,
  WarrantyClaimDto,
  WarrantyClaimQueryDto,
} from './assets.dto.js';
import { AssetsService } from './assets.service.js';
import { WarrantyClaimsService } from './warranty-claims.service.js';

const ASSET_ID = 'assetId';
const CLAIM_ID = 'claimId';
const VISIT_ERRORS = 'visit_closed, visit_wrong_property (visitId)';

@ApiTags('assets')
@Controller({ version: '1' })
export class AssetsController {
  constructor(
    private readonly assets: AssetsService,
    private readonly claims: WarrantyClaimsService,
  ) {}

  // ---- The register ----

  @Post('projects/:projectId/assets/from-handover')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('asset.edit')
  @ApiOperation({
    summary: 'Add the installed lighting to the register (done by itself at sign-off; safe again)',
  })
  @ApiOkResponse({ type: AssetRegisterBuildDto })
  @ApiNotFoundResponse({ description: 'project_not_found' })
  @ApiConflictResponse({ description: 'handover_not_completed, property_required' })
  buildFromHandover(
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
  ): Promise<AssetRegisterBuildDto> {
    return this.assets.buildFromHandover(projectId);
  }

  @Get('projects/:projectId/assets')
  @RequirePermissions('asset.read')
  @ApiOperation({ summary: 'What a project installed, with warranties (all statuses)' })
  @ApiOkResponse({ type: [AssetDto] })
  listForProject(@Param('projectId', new ParseUUIDPipe()) projectId: string): Promise<AssetDto[]> {
    return this.assets.listForProject(projectId);
  }

  @Get('properties/:propertyId/assets')
  @RequirePermissions('asset.read')
  @ApiOperation({ summary: "The property's asset register" })
  @ApiOkResponse({ type: [AssetDto] })
  @ApiNotFoundResponse({ description: 'property_not_found' })
  listForProperty(
    @Param('propertyId', new ParseUUIDPipe()) propertyId: string,
    @Query() query: AssetQueryDto,
  ): Promise<AssetDto[]> {
    return this.assets.listForProperty(propertyId, query);
  }

  @Post('properties/:propertyId/assets')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions('asset.edit')
  @ApiOperation({ summary: 'Add an asset by hand (put in later, or there before)' })
  @ApiCreatedResponse({ type: AssetDto })
  @ApiNotFoundResponse({ description: 'property_not_found, fixture_not_found' })
  @ApiConflictResponse({ description: `project_wrong_property, id_conflict, ${VISIT_ERRORS}` })
  @ApiUnprocessableEntityResponse({ description: 'name_required, fixture_for_kind' })
  create(
    @Param('propertyId', new ParseUUIDPipe()) propertyId: string,
    @Body() body: CreateAssetDto,
  ): Promise<AssetDto> {
    return this.assets.create(propertyId, body);
  }

  @Get('warranties/expiring')
  @RequirePermissions('asset.read')
  @ApiOperation({ summary: 'Assets whose warranties end soon, with the client (call list)' })
  @ApiOkResponse({ type: [ExpiringWarrantyDto] })
  expiring(@Query() query: ExpiringWarrantiesQueryDto): Promise<ExpiringWarrantyDto[]> {
    return this.assets.expiring(query);
  }

  @Get(`assets/:${ASSET_ID}`)
  @RequirePermissions('asset.read')
  @ApiOperation({ summary: 'An asset with its warranty claims and service history' })
  @ApiOkResponse({ type: AssetDetailDto })
  @ApiNotFoundResponse({ description: 'asset_not_found' })
  get(@Param(ASSET_ID, new ParseUUIDPipe()) id: string): Promise<AssetDetailDto> {
    return this.assets.get(id);
  }

  @Patch(`assets/:${ASSET_ID}`)
  @RequirePermissions('asset.edit')
  @ApiOperation({ summary: 'Change label, serial, settings or warranty dates' })
  @ApiOkResponse({ type: AssetDto })
  @ApiNotFoundResponse({ description: 'asset_not_found' })
  @ApiConflictResponse({ description: 'version_conflict' })
  update(
    @Param(ASSET_ID, new ParseUUIDPipe()) id: string,
    @Body() body: UpdateAssetDto,
  ): Promise<AssetDto> {
    return this.assets.update(id, body);
  }

  @Post(`assets/:${ASSET_ID}/replace`)
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions('asset.edit')
  @ApiOperation({ summary: 'Replace it: returns the new asset, with fresh warranties' })
  @ApiCreatedResponse({ type: AssetDto })
  @ApiNotFoundResponse({ description: 'asset_not_found, fixture_not_found' })
  @ApiConflictResponse({ description: `asset_not_active, id_conflict, ${VISIT_ERRORS}` })
  replace(
    @Param(ASSET_ID, new ParseUUIDPipe()) id: string,
    @Body() body: ReplaceAssetDto,
  ): Promise<AssetDto> {
    return this.assets.replace(id, body);
  }

  @Post(`assets/:${ASSET_ID}/remove`)
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('asset.edit')
  @ApiOperation({ summary: 'Mark it taken out (kept in the record)' })
  @ApiOkResponse({ type: AssetDto })
  @ApiConflictResponse({ description: `asset_not_active, ${VISIT_ERRORS}` })
  remove(
    @Param(ASSET_ID, new ParseUUIDPipe()) id: string,
    @Body() body: RemoveAssetDto,
  ): Promise<AssetDto> {
    return this.assets.remove(id, body);
  }

  // ---- Warranty claims ----

  @Post(`assets/:${ASSET_ID}/warranty-claims`)
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions('asset.edit')
  @ApiOperation({ summary: 'Open a warranty claim (records whether the warranty was running)' })
  @ApiCreatedResponse({ type: WarrantyClaimDto })
  @ApiConflictResponse({ description: `asset_not_active, id_conflict, ${VISIT_ERRORS}` })
  createClaim(
    @Param(ASSET_ID, new ParseUUIDPipe()) id: string,
    @Body() body: CreateWarrantyClaimDto,
  ): Promise<WarrantyClaimDto> {
    return this.claims.create(id, body);
  }

  @Get('warranty-claims')
  @RequirePermissions('asset.read')
  @ApiOperation({ summary: 'Warranty claims, newest first' })
  @ApiOkResponse({ type: [WarrantyClaimDto] })
  listClaims(@Query() query: WarrantyClaimQueryDto): Promise<WarrantyClaimDto[]> {
    return this.claims.list(query);
  }

  @Get(`warranty-claims/:${CLAIM_ID}`)
  @RequirePermissions('asset.read')
  @ApiOperation({ summary: 'A warranty claim' })
  @ApiOkResponse({ type: WarrantyClaimDto })
  @ApiNotFoundResponse({ description: 'warranty_claim_not_found' })
  getClaim(@Param(CLAIM_ID, new ParseUUIDPipe()) id: string): Promise<WarrantyClaimDto> {
    return this.claims.get(id);
  }

  @Post(`warranty-claims/:${CLAIM_ID}/submit`)
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('warranty.manage')
  @ApiOperation({ summary: 'Mark it sent to the manufacturer' })
  @ApiOkResponse({ type: WarrantyClaimDto })
  @ApiConflictResponse({ description: 'claim_status' })
  submitClaim(
    @Param(CLAIM_ID, new ParseUUIDPipe()) id: string,
    @Body() body: SubmitWarrantyClaimDto,
  ): Promise<WarrantyClaimDto> {
    return this.claims.submit(id, body);
  }

  @Post(`warranty-claims/:${CLAIM_ID}/decide`)
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('warranty.manage')
  @ApiOperation({ summary: 'Record the answer: approved or denied' })
  @ApiOkResponse({ type: WarrantyClaimDto })
  @ApiConflictResponse({ description: 'claim_status' })
  decideClaim(
    @Param(CLAIM_ID, new ParseUUIDPipe()) id: string,
    @Body() body: DecideWarrantyClaimDto,
  ): Promise<WarrantyClaimDto> {
    return this.claims.decide(id, body);
  }

  @Post(`warranty-claims/:${CLAIM_ID}/resolve`)
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('warranty.manage')
  @ApiOperation({ summary: 'Close it: repaired, replaced (updates the register), credited, none' })
  @ApiOkResponse({ type: WarrantyClaimDto })
  @ApiConflictResponse({ description: 'claim_status, asset_not_active' })
  @ApiUnprocessableEntityResponse({ description: 'replacement_required, replacement_not_expected' })
  resolveClaim(
    @Param(CLAIM_ID, new ParseUUIDPipe()) id: string,
    @Body() body: ResolveWarrantyClaimDto,
  ): Promise<WarrantyClaimDto> {
    return this.claims.resolve(id, body);
  }
}
