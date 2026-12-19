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
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';

import { RequirePermissions } from '../authz/decorators.js';
import { CreatePropertyDto, PropertyDto, UpdatePropertyDto } from './properties.dto.js';
import { PropertiesService } from './properties.service.js';

@ApiTags('customers')
@Controller({ path: 'customers/:customerId/properties', version: '1' })
export class PropertiesController {
  constructor(private readonly properties: PropertiesService) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions('customer.edit')
  @ApiOperation({ summary: 'Add a property to a client (audited)' })
  @ApiCreatedResponse({ type: PropertyDto })
  @ApiNotFoundResponse({ description: 'customer_not_found' })
  create(
    @Param('customerId', new ParseUUIDPipe()) customerId: string,
    @Body() body: CreatePropertyDto,
  ): Promise<PropertyDto> {
    return this.properties.create(customerId, body);
  }

  @Get()
  @RequirePermissions('customer.read')
  @ApiOperation({ summary: "A client's properties, oldest first" })
  @ApiOkResponse({ type: [PropertyDto] })
  list(@Param('customerId', new ParseUUIDPipe()) customerId: string): Promise<PropertyDto[]> {
    return this.properties.list(customerId);
  }

  @Get(':propertyId')
  @RequirePermissions('customer.read')
  @ApiOperation({ summary: 'One property' })
  @ApiOkResponse({ type: PropertyDto })
  @ApiNotFoundResponse({ description: 'customer_not_found or property_not_found' })
  get(
    @Param('customerId', new ParseUUIDPipe()) customerId: string,
    @Param('propertyId', new ParseUUIDPipe()) propertyId: string,
  ): Promise<PropertyDto> {
    return this.properties.get(customerId, propertyId);
  }

  @Patch(':propertyId')
  @RequirePermissions('customer.edit')
  @ApiOperation({ summary: 'Update a property (audited). Send null to clear an optional field.' })
  @ApiOkResponse({ type: PropertyDto })
  @ApiConflictResponse({ description: 'version_conflict: reload and retry' })
  update(
    @Param('customerId', new ParseUUIDPipe()) customerId: string,
    @Param('propertyId', new ParseUUIDPipe()) propertyId: string,
    @Body() body: UpdatePropertyDto,
  ): Promise<PropertyDto> {
    return this.properties.update(customerId, propertyId, body);
  }

  @Delete(':propertyId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions('customer.delete')
  @ApiOperation({ summary: 'Delete a property (soft delete, audited). Past projects keep it.' })
  @ApiNoContentResponse()
  remove(
    @Param('customerId', new ParseUUIDPipe()) customerId: string,
    @Param('propertyId', new ParseUUIDPipe()) propertyId: string,
  ): Promise<void> {
    return this.properties.remove(customerId, propertyId);
  }
}
