import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEmail,
  IsIn,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';

import { PageQueryDto } from '../../common/http/pagination.dto.js';
import {
  ORDER_ITEM_TYPES,
  PURCHASE_ORDER_STATUSES,
  type OrderItemType,
  type PurchaseOrderStatus,
} from '../../database/schema/index.js';
import { SupplierDto } from '../suppliers/suppliers.dto.js';

const MAX_QUANTITY = 100_000;
const MAX_PRICE_CENTS = 100_000_000;

export class OrdersFromBomDto {
  @ApiPropertyOptional({
    format: 'uuid',
    description: "A BOM of the project. Defaults to the signed proposal's chosen option's BOM.",
  })
  @IsOptional()
  @IsUUID()
  bomId?: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'Put everything on one order to this supplier. Without it, the BOM is split over the suppliers the company buys from: the best one gets every line it has a price for, the next one what is left, and so on.',
  })
  @IsOptional()
  @IsUUID()
  supplierId?: string;
}

export class CreateOrderLineDto {
  @ApiPropertyOptional({ format: 'uuid', description: 'Client-made id; sending it again is safe' })
  @IsOptional()
  @IsUUID()
  id?: string;

  @ApiPropertyOptional({ format: 'uuid', description: 'A catalog fixture' })
  @IsOptional()
  @IsUUID()
  fixtureId?: string;

  @ApiPropertyOptional({ format: 'uuid', description: 'A catalog accessory' })
  @IsOptional()
  @IsUUID()
  accessoryId?: string;

  @ApiPropertyOptional({
    maxLength: 300,
    description: 'What it is. Required without a fixture or accessory; defaults to its name.',
  })
  @IsOptional()
  @IsString()
  @Length(1, 300)
  description?: string;

  @ApiProperty({ minimum: 1, maximum: MAX_QUANTITY })
  @IsInt()
  @Min(1)
  @Max(MAX_QUANTITY)
  quantity: number;

  @ApiPropertyOptional({ maxLength: 100, description: "Defaults to the supplier's part number" })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  sku?: string;

  @ApiPropertyOptional({
    nullable: true,
    description: "Net unit price in cents. Defaults to the supplier's price less the discount.",
  })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsInt()
  @Min(0)
  @Max(MAX_PRICE_CENTS)
  unitPriceCents?: number | null;
}

export class UpdateOrderLineDto {
  @ApiPropertyOptional({ minimum: 1, maximum: MAX_QUANTITY })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(MAX_QUANTITY)
  quantity?: number;

  @ApiPropertyOptional({ maxLength: 300 })
  @IsOptional()
  @IsString()
  @Length(1, 300)
  description?: string;

  @ApiPropertyOptional({ maxLength: 100, nullable: true })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(100)
  sku?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsInt()
  @Min(0)
  @Max(MAX_PRICE_CENTS)
  unitPriceCents?: number | null;
}

export class CreateOrderDto {
  @ApiProperty({ format: 'uuid', description: 'An active supplier' })
  @IsUUID()
  supplierId: string;

  @ApiPropertyOptional({ maxLength: 500, nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  shipTo?: string | null;

  @ApiPropertyOptional({ example: '2027-02-01', nullable: true })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsISO8601({ strict: true })
  neededBy?: string | null;

  @ApiPropertyOptional({ maxLength: 2000, nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string | null;

  @ApiPropertyOptional({ type: [CreateOrderLineDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => CreateOrderLineDto)
  lines?: CreateOrderLineDto[];
}

export class UpdateOrderDto {
  @ApiProperty()
  @IsInt()
  version: number;

  @ApiPropertyOptional({ maxLength: 500, nullable: true })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(500)
  shipTo?: string | null;

  @ApiPropertyOptional({ example: '2027-02-01', nullable: true })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsISO8601({ strict: true })
  neededBy?: string | null;

  @ApiPropertyOptional({ maxLength: 2000, nullable: true })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(2000)
  notes?: string | null;
}

export const ORDER_SEND_METHODS = ['email', 'none'] as const;
export type OrderSendMethod = (typeof ORDER_SEND_METHODS)[number];

export class SendOrderDto {
  @ApiProperty()
  @IsInt()
  version: number;

  @ApiPropertyOptional({
    enum: ORDER_SEND_METHODS,
    default: 'email',
    description:
      "email: email the order to the supplier. none: it was placed some other way (phone, the supplier's website); just mark it sent.",
  })
  @IsOptional()
  @IsIn(ORDER_SEND_METHODS)
  method?: OrderSendMethod;

  @ApiPropertyOptional({ description: "Defaults to the supplier's order email" })
  @IsOptional()
  @IsEmail()
  to?: string;

  @ApiPropertyOptional({ maxLength: 2000, description: 'A note above the order in the email' })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  note?: string;
}

export class ConfirmOrderDto {
  @ApiProperty()
  @IsInt()
  version: number;

  @ApiPropertyOptional({ maxLength: 100, description: "The supplier's order number" })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  supplierReference?: string;

  @ApiPropertyOptional({ example: '2027-01-20' })
  @IsOptional()
  @IsISO8601({ strict: true })
  expectedOn?: string;
}

export class ReceiveOrderLineDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  lineId: string;

  @ApiProperty({ minimum: 0, description: 'How many have arrived in all (not how many more)' })
  @IsInt()
  @Min(0)
  @Max(MAX_QUANTITY)
  receivedQuantity: number;
}

export class ReceiveOrderDto {
  @ApiPropertyOptional({ description: 'Everything arrived' })
  @IsOptional()
  @IsBoolean()
  all?: boolean;

  @ApiPropertyOptional({ type: [ReceiveOrderLineDto] })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => ReceiveOrderLineDto)
  lines?: ReceiveOrderLineDto[];
}

export class CancelOrderDto {
  @ApiProperty()
  @IsInt()
  version: number;

  @ApiPropertyOptional({ maxLength: 1000 })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  reason?: string;
}

export class OrderQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ enum: PURCHASE_ORDER_STATUSES })
  @IsOptional()
  @IsIn(PURCHASE_ORDER_STATUSES)
  status?: PurchaseOrderStatus;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  projectId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  supplierId?: string;

  @ApiPropertyOptional({ description: 'true: only shop stock orders. false: only project orders.' })
  @IsOptional()
  @Transform(({ value }) => (value === 'true' ? true : value === 'false' ? false : value))
  @IsBoolean()
  stock?: boolean;
}

export class OrderLineDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: ORDER_ITEM_TYPES })
  itemType: OrderItemType;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  fixtureId: string | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  accessoryId: string | null;

  @ApiProperty()
  description: string;

  @ApiPropertyOptional({ nullable: true })
  sku: string | null;

  @ApiProperty()
  quantity: number;

  @ApiProperty({ enum: ['each', 'ft'] })
  unit: string;

  @ApiPropertyOptional({ nullable: true, description: 'Net of the discount' })
  unitPriceCents: number | null;

  @ApiPropertyOptional({ nullable: true })
  totalCents: number | null;

  @ApiProperty()
  receivedQuantity: number;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  bomLineId: string | null;

  @ApiProperty()
  version: number;
}

export class OrderDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiPropertyOptional({ format: 'uuid', nullable: true, description: 'Null for shop stock' })
  projectId: string | null;

  @ApiProperty()
  number: number;

  @ApiProperty({ enum: PURCHASE_ORDER_STATUSES })
  status: PurchaseOrderStatus;

  @ApiProperty({ description: 'Some lines arrived, not all' })
  partlyReceived: boolean;

  @ApiProperty({ type: SupplierDto })
  supplier: SupplierDto;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  proposalId: string | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  bomId: string | null;

  @ApiPropertyOptional({
    format: 'uuid',
    nullable: true,
    description: 'The marketplace checkout that made it',
  })
  checkoutId: string | null;

  @ApiProperty()
  currency: string;

  @ApiProperty()
  discountPct: number;

  @ApiPropertyOptional({ nullable: true })
  accountNumber: string | null;

  @ApiPropertyOptional({ nullable: true })
  shipTo: string | null;

  @ApiPropertyOptional({ nullable: true })
  neededBy: string | null;

  @ApiPropertyOptional({ nullable: true })
  notes: string | null;

  @ApiProperty({ description: 'Priced lines only' })
  subtotalCents: number;

  @ApiProperty({ description: 'Lines with no price yet (to be quoted by the supplier)' })
  unpricedLines: number;

  @ApiProperty({ type: [OrderLineDto] })
  lines: OrderLineDto[];

  @ApiPropertyOptional({ nullable: true })
  sentAt: Date | null;

  @ApiPropertyOptional({ nullable: true })
  sentTo: string | null;

  @ApiPropertyOptional({ nullable: true })
  confirmedAt: Date | null;

  @ApiPropertyOptional({ nullable: true })
  supplierReference: string | null;

  @ApiPropertyOptional({ nullable: true })
  expectedOn: string | null;

  @ApiPropertyOptional({ nullable: true })
  deliveredAt: Date | null;

  @ApiPropertyOptional({ nullable: true })
  cancelledAt: Date | null;

  @ApiPropertyOptional({ nullable: true })
  cancelReason: string | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true, description: 'The printable order' })
  documentId: string | null;

  @ApiProperty()
  createdAt: Date;

  @ApiProperty()
  version: number;
}

export class SkippedLineDto {
  @ApiProperty({ format: 'uuid' })
  bomLineId: string;

  @ApiProperty()
  description: string;

  @ApiProperty()
  quantity: number;
}

export class OrdersFromBomResultDto {
  @ApiProperty({ type: [OrderDto], description: 'One draft per supplier' })
  orders: OrderDto[];

  @ApiProperty({
    type: [SkippedLineDto],
    description: 'Custom BOM lines, left for the office to order by hand',
  })
  skipped: SkippedLineDto[];
}

export class OrderPageDto {
  @ApiProperty({ type: [OrderDto] })
  items: OrderDto[];

  @ApiPropertyOptional({ nullable: true, type: String })
  nextCursor: string | null;
}
