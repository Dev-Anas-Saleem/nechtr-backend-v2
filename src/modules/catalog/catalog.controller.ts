import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';

import { Authenticated } from '../authz/decorators.js';
import { BrandDto, FixtureDto, FixturePageDto, FixtureQueryDto } from './catalog.dto.js';
import { CatalogService } from './catalog.service.js';

/** The fixture catalog is the same for every company, so these routes need no X-Company-Id. */
@ApiTags('catalog')
@Controller({ path: 'catalog', version: '1' })
export class CatalogController {
  constructor(private readonly catalog: CatalogService) {}

  @Get('brands')
  @Authenticated()
  @ApiOperation({ summary: 'Fixture brands, by name' })
  @ApiOkResponse({ type: [BrandDto] })
  brands(): Promise<BrandDto[]> {
    return this.catalog.listBrands();
  }

  @Get('fixtures')
  @Authenticated()
  @ApiOperation({ summary: 'Search the fixture catalog by name, model, brand, type or beam' })
  @ApiOkResponse({ type: FixturePageDto })
  fixtures(@Query() query: FixtureQueryDto): Promise<FixturePageDto> {
    return this.catalog.listFixtures({ ...query, includeInactive: false });
  }

  @Get('fixtures/:fixtureId')
  @Authenticated()
  @ApiOperation({ summary: 'One fixture with its specs' })
  @ApiOkResponse({ type: FixtureDto })
  @ApiNotFoundResponse({ description: 'fixture_not_found' })
  fixture(@Param('fixtureId', new ParseUUIDPipe()) fixtureId: string): Promise<FixtureDto> {
    return this.catalog.getFixture(fixtureId);
  }
}
