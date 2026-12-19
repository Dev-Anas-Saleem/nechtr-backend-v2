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
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';

import { RequirePermissions } from '../authz/decorators.js';
import {
  CreateCustomerDto,
  CustomerDetailDto,
  CustomerDto,
  CustomerPageDto,
  CustomerQueryDto,
  UpdateCustomerDto,
} from './customers.dto.js';
import { CustomersService } from './customers.service.js';

@ApiTags('customers')
@Controller({ path: 'customers', version: '1' })
export class CustomersController {
  constructor(private readonly customers: CustomersService) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions('customer.edit')
  @ApiOperation({
    summary: 'Add a client, optionally with their first property in the same call (audited)',
  })
  @ApiCreatedResponse({ type: CustomerDetailDto })
  @ApiConflictResponse({ description: 'id_conflict: the client-made id is already used' })
  create(@Body() body: CreateCustomerDto): Promise<CustomerDetailDto> {
    return this.customers.create(body);
  }

  @Get()
  @RequirePermissions('customer.read')
  @ApiOperation({ summary: 'Clients of the current company, newest first' })
  @ApiOkResponse({ type: CustomerPageDto })
  list(@Query() query: CustomerQueryDto): Promise<CustomerPageDto> {
    return this.customers.list(query);
  }

  @Get(':customerId')
  @RequirePermissions('customer.read')
  @ApiOperation({ summary: 'One client with their properties' })
  @ApiOkResponse({ type: CustomerDetailDto })
  @ApiNotFoundResponse({ description: 'customer_not_found' })
  get(@Param('customerId', new ParseUUIDPipe()) customerId: string): Promise<CustomerDetailDto> {
    return this.customers.get(customerId);
  }

  @Patch(':customerId')
  @RequirePermissions('customer.edit')
  @ApiOperation({ summary: 'Update a client (audited). Send null to clear an optional field.' })
  @ApiOkResponse({ type: CustomerDto })
  @ApiConflictResponse({ description: 'version_conflict: reload and retry' })
  update(
    @Param('customerId', new ParseUUIDPipe()) customerId: string,
    @Body() body: UpdateCustomerDto,
  ): Promise<CustomerDto> {
    return this.customers.update(customerId, body);
  }

  @Delete(':customerId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions('customer.delete')
  @ApiOperation({
    summary:
      'Delete a client and their properties (soft delete, audited). Past projects keep them.',
  })
  @ApiNoContentResponse()
  remove(@Param('customerId', new ParseUUIDPipe()) customerId: string): Promise<void> {
    return this.customers.remove(customerId);
  }
}
