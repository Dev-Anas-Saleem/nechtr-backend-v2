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
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';

import { RequirePlatformRoles } from '../authz/decorators.js';
import {
  AccessoryDto,
  AccessoryPageDto,
  AdminAccessoryQueryDto,
  CreateAccessoryDto,
  UpdateAccessoryDto,
} from './accessories.dto.js';
import { AccessoriesService } from './accessories.service.js';
import {
  AdminFixtureQueryDto,
  BrandDto,
  CreateBrandDto,
  CreateFixtureDto,
  FixtureDto,
  FixturePageDto,
  UpdateBrandDto,
  UpdateFixtureDto,
} from './catalog.dto.js';
import { CatalogService } from './catalog.service.js';

/**
 * Catalog editing for Nechtr staff (web admin). Fixtures are retired with `active: false`, never
 * deleted, so past designs and parts lists keep pointing at them.
 */
@ApiTags('admin')
@Controller({ path: 'admin/catalog', version: '1' })
export class CatalogAdminController {
  constructor(
    private readonly catalog: CatalogService,
    private readonly accessories: AccessoriesService,
  ) {}

  @Get('brands')
  @RequirePlatformRoles('super_admin', 'catalog_editor')
  @ApiOperation({ summary: 'Admin: all brands, including retired ones' })
  @ApiOkResponse({ type: [BrandDto] })
  brands(): Promise<BrandDto[]> {
    return this.catalog.listBrands(true);
  }

  @Post('brands')
  @HttpCode(HttpStatus.CREATED)
  @RequirePlatformRoles('super_admin', 'catalog_editor')
  @ApiOperation({ summary: 'Admin: add a brand (audited)' })
  @ApiCreatedResponse({ type: BrandDto })
  @ApiConflictResponse({ description: 'brand_exists' })
  createBrand(@Body() body: CreateBrandDto): Promise<BrandDto> {
    return this.catalog.createBrand(body);
  }

  @Patch('brands/:brandId')
  @RequirePlatformRoles('super_admin', 'catalog_editor')
  @ApiOperation({ summary: 'Admin: rename or retire a brand (audited)' })
  @ApiOkResponse({ type: BrandDto })
  updateBrand(
    @Param('brandId', new ParseUUIDPipe()) brandId: string,
    @Body() body: UpdateBrandDto,
  ): Promise<BrandDto> {
    return this.catalog.updateBrand(brandId, body);
  }

  @Get('fixtures')
  @RequirePlatformRoles('super_admin', 'catalog_editor')
  @ApiOperation({ summary: 'Admin: search fixtures, optionally including retired ones' })
  @ApiOkResponse({ type: FixturePageDto })
  fixtures(@Query() query: AdminFixtureQueryDto): Promise<FixturePageDto> {
    return this.catalog.listFixtures(query, query.includeInactive);
  }

  @Post('fixtures')
  @HttpCode(HttpStatus.CREATED)
  @RequirePlatformRoles('super_admin', 'catalog_editor')
  @ApiOperation({ summary: 'Admin: add a fixture (audited)' })
  @ApiCreatedResponse({ type: FixtureDto })
  @ApiConflictResponse({ description: 'fixture_exists: the brand already has this model' })
  createFixture(@Body() body: CreateFixtureDto): Promise<FixtureDto> {
    return this.catalog.createFixture(body);
  }

  @Patch('fixtures/:fixtureId')
  @RequirePlatformRoles('super_admin', 'catalog_editor')
  @ApiOperation({ summary: 'Admin: edit or retire a fixture (audited)' })
  @ApiOkResponse({ type: FixtureDto })
  updateFixture(
    @Param('fixtureId', new ParseUUIDPipe()) fixtureId: string,
    @Body() body: UpdateFixtureDto,
  ): Promise<FixtureDto> {
    return this.catalog.updateFixture(fixtureId, body);
  }

  @Get('accessories')
  @RequirePlatformRoles('super_admin', 'catalog_editor')
  @ApiOperation({ summary: 'Admin: search accessories, optionally including retired ones' })
  @ApiOkResponse({ type: AccessoryPageDto })
  listAccessories(@Query() query: AdminAccessoryQueryDto): Promise<AccessoryPageDto> {
    return this.accessories.list(query, query.includeInactive);
  }

  @Post('accessories')
  @HttpCode(HttpStatus.CREATED)
  @RequirePlatformRoles('super_admin', 'catalog_editor')
  @ApiOperation({ summary: 'Admin: add an accessory (audited)' })
  @ApiCreatedResponse({ type: AccessoryDto })
  @ApiConflictResponse({ description: 'accessory_exists: the brand already has this model' })
  createAccessory(@Body() body: CreateAccessoryDto): Promise<AccessoryDto> {
    return this.accessories.create(body);
  }

  @Patch('accessories/:accessoryId')
  @RequirePlatformRoles('super_admin', 'catalog_editor')
  @ApiOperation({ summary: 'Admin: edit or retire an accessory (audited)' })
  @ApiOkResponse({ type: AccessoryDto })
  updateAccessory(
    @Param('accessoryId', new ParseUUIDPipe()) accessoryId: string,
    @Body() body: UpdateAccessoryDto,
  ): Promise<AccessoryDto> {
    return this.accessories.update(accessoryId, body);
  }
}
