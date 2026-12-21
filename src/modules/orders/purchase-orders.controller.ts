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
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';

import { RequirePermissions } from '../authz/decorators.js';
import {
  CancelOrderDto,
  ConfirmOrderDto,
  CreateOrderDto,
  CreateOrderLineDto,
  OrderDto,
  OrderPageDto,
  OrderQueryDto,
  OrdersFromBomDto,
  OrdersFromBomResultDto,
  ReceiveOrderDto,
  SendOrderDto,
  UpdateOrderDto,
  UpdateOrderLineDto,
} from './orders.dto.js';
import { PurchaseOrdersService } from './purchase-orders.service.js';

const ORDER_ID = 'orderId';

@ApiTags('orders')
@Controller({ version: '1' })
export class PurchaseOrdersController {
  constructor(private readonly orders: PurchaseOrdersService) {}

  @Post('projects/:projectId/orders/from-bom')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions('order.edit')
  @ApiOperation({
    summary: 'Draft supplier orders from a BOM: one per supplier (multi-brand ordering)',
    description:
      "Uses the signed option's BOM unless one is named. Each line goes to the best supplier that prices it (preferred, most complete, cheapest), so a second supplier only gets what the first can't supply. Lines nobody prices go on the first order to be quoted; custom lines are listed as skipped.",
  })
  @ApiCreatedResponse({ type: OrdersFromBomResultDto })
  @ApiConflictResponse({ description: 'bom_already_ordered, no_suppliers' })
  @ApiUnprocessableEntityResponse({ description: 'bom_required' })
  createFromBom(
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Body() body: OrdersFromBomDto,
  ): Promise<OrdersFromBomResultDto> {
    return this.orders.createFromBom(projectId, body);
  }

  @Post('projects/:projectId/orders')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions('order.edit')
  @ApiOperation({ summary: 'Draft an order by hand, to any supplier (audited)' })
  @ApiCreatedResponse({ type: OrderDto })
  @ApiUnprocessableEntityResponse({ description: 'order_line_invalid, fixture_unavailable' })
  create(
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Body() body: CreateOrderDto,
  ): Promise<OrderDto> {
    return this.orders.create(projectId, body);
  }

  @Get('projects/:projectId/orders')
  @RequirePermissions('order.read')
  @ApiOperation({ summary: "A project's supplier orders, oldest first" })
  @ApiOkResponse({ type: [OrderDto] })
  listForProject(@Param('projectId', new ParseUUIDPipe()) projectId: string): Promise<OrderDto[]> {
    return this.orders.listForProject(projectId);
  }

  @Get('orders')
  @RequirePermissions('order.read')
  @ApiOperation({ summary: "The company's supplier orders, newest first, by status or supplier" })
  @ApiOkResponse({ type: OrderPageDto })
  list(@Query() query: OrderQueryDto): Promise<OrderPageDto> {
    return this.orders.list(query);
  }

  @Get(`orders/:${ORDER_ID}`)
  @RequirePermissions('order.read')
  @ApiOperation({ summary: 'One order with its lines' })
  @ApiOkResponse({ type: OrderDto })
  @ApiNotFoundResponse({ description: 'purchase_order_not_found' })
  get(@Param(ORDER_ID, new ParseUUIDPipe()) id: string): Promise<OrderDto> {
    return this.orders.get(id);
  }

  @Patch(`orders/:${ORDER_ID}`)
  @RequirePermissions('order.edit')
  @ApiOperation({ summary: 'Change where and when a draft is delivered, or its note' })
  @ApiOkResponse({ type: OrderDto })
  @ApiConflictResponse({ description: 'version_conflict, order_not_draft' })
  update(
    @Param(ORDER_ID, new ParseUUIDPipe()) id: string,
    @Body() body: UpdateOrderDto,
  ): Promise<OrderDto> {
    return this.orders.update(id, body);
  }

  @Delete(`orders/:${ORDER_ID}`)
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions('order.edit')
  @ApiOperation({ summary: 'Delete a draft (audited)' })
  @ApiNoContentResponse()
  @ApiConflictResponse({ description: 'order_not_draft' })
  async remove(@Param(ORDER_ID, new ParseUUIDPipe()) id: string): Promise<void> {
    await this.orders.remove(id);
  }

  @Post(`orders/:${ORDER_ID}/lines`)
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions('order.edit')
  @ApiOperation({
    summary: "Add a line to a draft, priced from the supplier's list unless a price is given",
  })
  @ApiCreatedResponse({ type: OrderDto })
  @ApiConflictResponse({ description: 'order_not_draft, id_conflict' })
  addLine(
    @Param(ORDER_ID, new ParseUUIDPipe()) id: string,
    @Body() body: CreateOrderLineDto,
  ): Promise<OrderDto> {
    return this.orders.addLine(id, body);
  }

  @Patch(`orders/:${ORDER_ID}/lines/:lineId`)
  @RequirePermissions('order.edit')
  @ApiOperation({ summary: 'Change the quantity, part number or price of a line of a draft' })
  @ApiOkResponse({ type: OrderDto })
  @ApiConflictResponse({ description: 'order_not_draft' })
  updateLine(
    @Param(ORDER_ID, new ParseUUIDPipe()) id: string,
    @Param('lineId', new ParseUUIDPipe()) lineId: string,
    @Body() body: UpdateOrderLineDto,
  ): Promise<OrderDto> {
    return this.orders.updateLine(id, lineId, body);
  }

  @Delete(`orders/:${ORDER_ID}/lines/:lineId`)
  @RequirePermissions('order.edit')
  @ApiOperation({ summary: 'Take a line off a draft' })
  @ApiOkResponse({ type: OrderDto })
  @ApiConflictResponse({ description: 'order_not_draft' })
  removeLine(
    @Param(ORDER_ID, new ParseUUIDPipe()) id: string,
    @Param('lineId', new ParseUUIDPipe()) lineId: string,
  ): Promise<OrderDto> {
    return this.orders.removeLine(id, lineId);
  }

  @Post(`orders/:${ORDER_ID}/send`)
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('order.place')
  @ApiOperation({
    summary: 'Place the order: email it to the supplier, or mark it sent (audited)',
    description:
      "Makes the printable order (PDF) and moves the project to ordered. With the company setting ordersRequireDeposit (on by default), waits until the signed proposal's deposit is paid.",
  })
  @ApiOkResponse({ type: OrderDto })
  @ApiConflictResponse({
    description: 'version_conflict, order_not_draft, order_empty, deposit_not_paid',
  })
  @ApiUnprocessableEntityResponse({ description: 'supplier_email_missing' })
  send(
    @Param(ORDER_ID, new ParseUUIDPipe()) id: string,
    @Body() body: SendOrderDto,
  ): Promise<OrderDto> {
    return this.orders.send(id, body);
  }

  @Post(`orders/:${ORDER_ID}/confirm`)
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('order.edit')
  @ApiOperation({ summary: "Record the supplier's confirmation: their number and delivery date" })
  @ApiOkResponse({ type: OrderDto })
  @ApiConflictResponse({ description: 'version_conflict, order_not_sent' })
  confirm(
    @Param(ORDER_ID, new ParseUUIDPipe()) id: string,
    @Body() body: ConfirmOrderDto,
  ): Promise<OrderDto> {
    return this.orders.confirm(id, body);
  }

  @Post(`orders/:${ORDER_ID}/receive`)
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('order.edit')
  @ApiOperation({
    summary: 'Record what arrived, line by line or all at once',
    description:
      'Quantities are totals so far, not increments. When every line is in, the order is delivered.',
  })
  @ApiOkResponse({ type: OrderDto })
  @ApiConflictResponse({ description: 'order_not_sent, order_delivered' })
  @ApiUnprocessableEntityResponse({ description: 'receipt_empty, received_too_many' })
  receive(
    @Param(ORDER_ID, new ParseUUIDPipe()) id: string,
    @Body() body: ReceiveOrderDto,
  ): Promise<OrderDto> {
    return this.orders.receive(id, body);
  }

  @Post(`orders/:${ORDER_ID}/cancel`)
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('order.place')
  @ApiOperation({
    summary: 'Call an order off; an emailed order gets a cancellation email (audited)',
  })
  @ApiOkResponse({ type: OrderDto })
  @ApiConflictResponse({ description: 'version_conflict, order_delivered' })
  cancel(
    @Param(ORDER_ID, new ParseUUIDPipe()) id: string,
    @Body() body: CancelOrderDto,
  ): Promise<OrderDto> {
    return this.orders.cancel(id, body);
  }
}
