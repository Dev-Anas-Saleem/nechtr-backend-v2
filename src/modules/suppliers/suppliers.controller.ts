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
  Put,
} from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';

import { Authenticated, RequirePermissions, RequirePlatformRoles } from '../authz/decorators.js';
import {
  CompanySupplierDto,
  CreateSupplierDto,
  LinkSupplierDto,
  PutSupplierItemsDto,
  SupplierDto,
  SupplierItemDto,
  UpdateSupplierDto,
} from './suppliers.dto.js';
import { SuppliersService } from './suppliers.service.js';

@ApiTags('suppliers')
@Controller({ version: '1' })
export class SuppliersController {
  constructor(private readonly suppliers: SuppliersService) {}

  @Get('suppliers')
  @Authenticated()
  @ApiOperation({ summary: 'Suppliers a company can order from, by name' })
  @ApiOkResponse({ type: [SupplierDto] })
  list(): Promise<SupplierDto[]> {
    return this.suppliers.listActive();
  }

  @Get('company-suppliers')
  @RequirePermissions('bom.read')
  @ApiOperation({ summary: 'The suppliers this company buys from, preferred first' })
  @ApiOkResponse({ type: [CompanySupplierDto] })
  linked(): Promise<CompanySupplierDto[]> {
    return this.suppliers.listLinked();
  }

  @Put('company-suppliers/:supplierId')
  @RequirePermissions('company.settings.edit')
  @ApiOperation({ summary: 'Add or change a supplier the company buys from (audited)' })
  @ApiOkResponse({ type: CompanySupplierDto })
  @ApiUnprocessableEntityResponse({ description: 'supplier_unavailable' })
  link(
    @Param('supplierId', new ParseUUIDPipe()) supplierId: string,
    @Body() body: LinkSupplierDto,
  ): Promise<CompanySupplierDto> {
    return this.suppliers.link(supplierId, body);
  }

  @Delete('company-suppliers/:supplierId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions('company.settings.edit')
  @ApiOperation({ summary: 'Stop buying from a supplier (audited)' })
  @ApiNoContentResponse()
  unlink(@Param('supplierId', new ParseUUIDPipe()) supplierId: string): Promise<void> {
    return this.suppliers.unlink(supplierId);
  }
}

/** Suppliers and price lists, for Nechtr staff. Retired with `active: false`, never deleted. */
@ApiTags('admin')
@Controller({ path: 'admin/suppliers', version: '1' })
export class SuppliersAdminController {
  constructor(private readonly suppliers: SuppliersService) {}

  @Get()
  @RequirePlatformRoles('super_admin', 'catalog_editor')
  @ApiOperation({ summary: 'Admin: all suppliers, including retired ones' })
  @ApiOkResponse({ type: [SupplierDto] })
  list(): Promise<SupplierDto[]> {
    return this.suppliers.listAll();
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @RequirePlatformRoles('super_admin', 'catalog_editor')
  @ApiOperation({ summary: 'Admin: add a supplier (audited)' })
  @ApiCreatedResponse({ type: SupplierDto })
  @ApiConflictResponse({ description: 'supplier_exists' })
  create(@Body() body: CreateSupplierDto): Promise<SupplierDto> {
    return this.suppliers.create(body);
  }

  @Patch(':supplierId')
  @RequirePlatformRoles('super_admin', 'catalog_editor')
  @ApiOperation({ summary: 'Admin: edit or retire a supplier (audited)' })
  @ApiOkResponse({ type: SupplierDto })
  update(
    @Param('supplierId', new ParseUUIDPipe()) supplierId: string,
    @Body() body: UpdateSupplierDto,
  ): Promise<SupplierDto> {
    return this.suppliers.update(supplierId, body);
  }

  @Get(':supplierId/items')
  @RequirePlatformRoles('super_admin', 'catalog_editor')
  @ApiOperation({ summary: "Admin: the supplier's price list" })
  @ApiOkResponse({ type: [SupplierItemDto] })
  items(@Param('supplierId', new ParseUUIDPipe()) supplierId: string): Promise<SupplierItemDto[]> {
    return this.suppliers.listItems(supplierId);
  }

  @Put(':supplierId/items')
  @RequirePlatformRoles('super_admin', 'catalog_editor')
  @ApiOperation({ summary: 'Admin: add or update prices (audited)' })
  @ApiOkResponse({ type: [SupplierItemDto] })
  @ApiUnprocessableEntityResponse({ description: 'supplier_item_invalid, catalog_item_unknown' })
  putItems(
    @Param('supplierId', new ParseUUIDPipe()) supplierId: string,
    @Body() body: PutSupplierItemsDto,
  ): Promise<SupplierItemDto[]> {
    return this.suppliers.putItems(supplierId, body);
  }
}
