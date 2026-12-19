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
  Res,
} from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProduces,
  ApiTags,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import type { Response } from 'express';

import { RequirePermissions } from '../authz/decorators.js';
import { SupplierQuoteDto } from '../suppliers/suppliers.dto.js';
import {
  BomDto,
  BomPricingQueryDto,
  BomSummaryDto,
  CreateBomDto,
  CreateBomLineDto,
  UpdateBomDto,
  UpdateBomLineDto,
} from './boms.dto.js';
import { BomsService } from './boms.service.js';

const PROJECT = 'projectId';
const BOM = 'bomId';

@ApiTags('bom')
@Controller({ path: 'projects/:projectId/boms', version: '1' })
export class BomsController {
  constructor(private readonly boms: BomsService) {}

  @Get()
  @RequirePermissions('bom.read')
  @ApiOperation({ summary: "The project's bills of materials, newest first" })
  @ApiOkResponse({ type: [BomSummaryDto] })
  list(@Param(PROJECT, new ParseUUIDPipe()) projectId: string): Promise<BomSummaryDto[]> {
    return this.boms.list(projectId);
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions('bom.edit')
  @ApiOperation({
    summary: 'Start a BOM, by default from the fixtures placed on the project (audited)',
  })
  @ApiCreatedResponse({ type: BomDto })
  create(
    @Param(PROJECT, new ParseUUIDPipe()) projectId: string,
    @Body() body: CreateBomDto,
  ): Promise<BomDto> {
    return this.boms.create(projectId, body);
  }

  @Get(':bomId')
  @RequirePermissions('bom.read')
  @ApiOperation({ summary: 'A BOM with its lines' })
  @ApiOkResponse({ type: BomDto })
  get(
    @Param(PROJECT, new ParseUUIDPipe()) projectId: string,
    @Param(BOM, new ParseUUIDPipe()) bomId: string,
  ): Promise<BomDto> {
    return this.boms.get(projectId, bomId);
  }

  @Get(':bomId/export.csv')
  @RequirePermissions('bom.read')
  @ApiOperation({ summary: 'The BOM as a CSV file' })
  @ApiProduces('text/csv')
  @ApiOkResponse({
    description:
      'Type, Brand, Model, Name, Quantity, Unit, Source, Notes; with supplierId also Supplier ' +
      'SKU, Unit price, Line total and a subtotal row',
  })
  async exportCsv(
    @Param(PROJECT, new ParseUUIDPipe()) projectId: string,
    @Param(BOM, new ParseUUIDPipe()) bomId: string,
    @Query() query: BomPricingQueryDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<string> {
    const { filename, csv } = await this.boms.exportCsv(projectId, bomId, query.supplierId);

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);

    return csv;
  }

  @Get(':bomId/pricing')
  @RequirePermissions('bom.read')
  @ApiOperation({
    summary: 'Price the BOM by supplier, with the company discount',
    description: 'Without supplierId: every supplier the company buys from, preferred first.',
  })
  @ApiOkResponse({ type: [SupplierQuoteDto] })
  pricing(
    @Param(PROJECT, new ParseUUIDPipe()) projectId: string,
    @Param(BOM, new ParseUUIDPipe()) bomId: string,
    @Query() query: BomPricingQueryDto,
  ): Promise<SupplierQuoteDto[]> {
    return this.boms.pricing(projectId, bomId, query.supplierId);
  }

  @Patch(':bomId')
  @RequirePermissions('bom.edit')
  @ApiOperation({ summary: 'Rename a BOM or change its notes (audited)' })
  @ApiOkResponse({ type: BomDto })
  @ApiConflictResponse({ description: 'version_conflict: reload and retry' })
  update(
    @Param(PROJECT, new ParseUUIDPipe()) projectId: string,
    @Param(BOM, new ParseUUIDPipe()) bomId: string,
    @Body() body: UpdateBomDto,
  ): Promise<BomDto> {
    return this.boms.update(projectId, bomId, body);
  }

  @Delete(':bomId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions('bom.edit')
  @ApiOperation({ summary: 'Delete a BOM and its lines (audited)' })
  @ApiNoContentResponse()
  remove(
    @Param(PROJECT, new ParseUUIDPipe()) projectId: string,
    @Param(BOM, new ParseUUIDPipe()) bomId: string,
  ): Promise<void> {
    return this.boms.remove(projectId, bomId);
  }

  @Post(':bomId/sync-survey')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('bom.edit')
  @ApiOperation({
    summary: "Replace the cable and transformer lines with the site survey's wiring (audited)",
    description:
      'Cable is totalled by gauge with slack and rounded up to spools. While a BOM has survey ' +
      'lines, bundle rules for wire and transformers are skipped.',
  })
  @ApiOkResponse({ type: BomDto })
  @ApiNotFoundResponse({ description: 'site_survey_not_found' })
  syncSurvey(
    @Param(PROJECT, new ParseUUIDPipe()) projectId: string,
    @Param(BOM, new ParseUUIDPipe()) bomId: string,
  ): Promise<BomDto> {
    return this.boms.syncSurvey(projectId, bomId);
  }

  @Post(':bomId/sync-design')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('bom.edit')
  @ApiOperation({
    summary: "Replace the design lines with the project's placed fixtures now (audited)",
    description: 'Voice and manual lines stay. Bundle lines are recomputed.',
  })
  @ApiOkResponse({ type: BomDto })
  syncDesign(
    @Param(PROJECT, new ParseUUIDPipe()) projectId: string,
    @Param(BOM, new ParseUUIDPipe()) bomId: string,
  ): Promise<BomDto> {
    return this.boms.syncDesign(projectId, bomId);
  }

  @Post(':bomId/lines')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions('bom.edit')
  @ApiOperation({ summary: 'Add a fixture, accessory or custom line (audited)' })
  @ApiCreatedResponse({ type: BomDto })
  @ApiUnprocessableEntityResponse({
    description: 'line_item_required, fixture_unavailable, accessory_unavailable',
  })
  addLine(
    @Param(PROJECT, new ParseUUIDPipe()) projectId: string,
    @Param(BOM, new ParseUUIDPipe()) bomId: string,
    @Body() body: CreateBomLineDto,
  ): Promise<BomDto> {
    return this.boms.addLine(projectId, bomId, body);
  }

  @Patch(':bomId/lines/:lineId')
  @RequirePermissions('bom.edit')
  @ApiOperation({ summary: "Change a line's quantity or notes (audited)" })
  @ApiOkResponse({ type: BomDto })
  @ApiConflictResponse({ description: 'version_conflict: reload and retry' })
  updateLine(
    @Param(PROJECT, new ParseUUIDPipe()) projectId: string,
    @Param(BOM, new ParseUUIDPipe()) bomId: string,
    @Param('lineId', new ParseUUIDPipe()) lineId: string,
    @Body() body: UpdateBomLineDto,
  ): Promise<BomDto> {
    return this.boms.updateLine(projectId, bomId, lineId, body);
  }

  @Delete(':bomId/lines/:lineId')
  @RequirePermissions('bom.edit')
  @ApiOperation({ summary: 'Remove a line (audited). Bundle lines are set to 0 instead.' })
  @ApiOkResponse({ type: BomDto })
  @ApiConflictResponse({ description: 'bundle_line' })
  removeLine(
    @Param(PROJECT, new ParseUUIDPipe()) projectId: string,
    @Param(BOM, new ParseUUIDPipe()) bomId: string,
    @Param('lineId', new ParseUUIDPipe()) lineId: string,
  ): Promise<BomDto> {
    return this.boms.removeLine(projectId, bomId, lineId);
  }
}
