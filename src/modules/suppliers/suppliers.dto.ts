import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEmail,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUrl,
  IsUUID,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';

import { STOCK_STATUSES, type StockStatus } from '../../database/schema/index.js';

export class CreateSupplierDto {
  @ApiProperty({ example: 'Valley Lighting Supply', maxLength: 120 })
  @IsString()
  @Length(1, 120)
  name: string;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsUrl({ require_protocol: true })
  website?: string | null;

  @ApiPropertyOptional({ nullable: true, example: 'orders@valley.example' })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsEmail()
  orderEmail?: string | null;

  @ApiPropertyOptional({ nullable: true, maxLength: 40 })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(40)
  phone?: string | null;

  @ApiPropertyOptional({
    nullable: true,
    maxLength: 1000,
    description: 'What they carry and where they ship, shown in the marketplace',
  })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(1000)
  description?: string | null;

  @ApiPropertyOptional({
    nullable: true,
    example: 25000,
    description: 'Orders below this usually cost extra, in cents. The cart warns about it.',
  })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsInt()
  @Min(0)
  @Max(100_000_000)
  minOrderCents?: number | null;

  @ApiPropertyOptional({ default: 'USD', description: 'ISO 4217 code of its prices' })
  @IsOptional()
  @Matches(/^[A-Z]{3}$/)
  currency?: string;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  active?: boolean;
}

export class UpdateSupplierDto extends PartialType(CreateSupplierDto) {
  @ApiProperty({ description: 'The version you last read. A stale version returns 409.' })
  @IsInt()
  @Min(1)
  version: number;
}

export class SupplierDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;

  @ApiPropertyOptional({ nullable: true })
  website: string | null;

  @ApiPropertyOptional({ nullable: true })
  orderEmail: string | null;

  @ApiPropertyOptional({ nullable: true })
  phone: string | null;

  @ApiPropertyOptional({ nullable: true })
  description: string | null;

  @ApiPropertyOptional({ nullable: true })
  minOrderCents: number | null;

  @ApiProperty({ example: 'USD' })
  currency: string;

  @ApiProperty()
  active: boolean;

  @ApiProperty()
  version: number;
}

export class SupplierItemInputDto {
  @ApiPropertyOptional({ format: 'uuid', description: 'Give fixtureId or accessoryId' })
  @IsOptional()
  @IsUUID()
  fixtureId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  accessoryId?: string;

  @ApiProperty({ example: 'VLS-88123', maxLength: 60 })
  @IsString()
  @Length(1, 60)
  sku: string;

  @ApiProperty({ example: 8999, description: 'List price per unit (per foot for wire), in cents' })
  @IsInt()
  @Min(0)
  @Max(100_000_000)
  unitPriceCents: number;

  @ApiPropertyOptional({
    enum: STOCK_STATUSES,
    description: 'Left out: unchanged, or unknown for a new price',
  })
  @IsOptional()
  @IsIn(STOCK_STATUSES)
  stockStatus?: StockStatus;

  @ApiPropertyOptional({ nullable: true, example: 5, description: 'Usual days to delivery' })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsInt()
  @Min(0)
  @Max(730)
  leadTimeDays?: number | null;

  @ApiPropertyOptional({ minimum: 1, description: 'Fewest units sold at once (1 by default)' })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100_000)
  minQuantity?: number;

  @ApiPropertyOptional({
    minimum: 1,
    description: 'Sold in steps of this many units, such as 250 for a 250 ft spool (1 by default)',
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100_000)
  orderMultiple?: number;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  active?: boolean;
}

export class PutSupplierItemsDto {
  @ApiProperty({
    type: [SupplierItemInputDto],
    description: 'Adds or updates these prices; items not listed are left as they are',
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(1000)
  @ValidateNested({ each: true })
  @Type(() => SupplierItemInputDto)
  items: SupplierItemInputDto[];
}

export class SupplierItemDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  fixtureId: string | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  accessoryId: string | null;

  @ApiProperty()
  sku: string;

  @ApiProperty()
  unitPriceCents: number;

  @ApiProperty({ enum: STOCK_STATUSES })
  stockStatus: StockStatus;

  @ApiPropertyOptional({ nullable: true })
  leadTimeDays: number | null;

  @ApiProperty()
  minQuantity: number;

  @ApiProperty()
  orderMultiple: number;

  @ApiProperty()
  active: boolean;
}

export class LinkSupplierDto {
  @ApiPropertyOptional({ nullable: true, maxLength: 60, example: 'ACCT-4411' })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(60)
  accountNumber?: string | null;

  @ApiPropertyOptional({ minimum: 0, maximum: 100, default: 0, example: 12.5 })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(100)
  discountPct?: number;

  @ApiPropertyOptional({
    default: false,
    description: 'The one the company orders from by default. Setting it clears the old one.',
  })
  @IsOptional()
  @IsBoolean()
  preferred?: boolean;
}

export class CompanySupplierDto {
  @ApiProperty({ type: SupplierDto })
  supplier: SupplierDto;

  @ApiPropertyOptional({ nullable: true })
  accountNumber: string | null;

  @ApiProperty()
  discountPct: number;

  @ApiProperty()
  preferred: boolean;

  @ApiProperty()
  version: number;
}

export class PricedLineDto {
  @ApiProperty({ format: 'uuid' })
  lineId: string;

  @ApiPropertyOptional({ nullable: true, description: "The supplier's part number" })
  sku: string | null;

  @ApiPropertyOptional({ nullable: true, description: 'List price per unit, cents' })
  unitPriceCents: number | null;

  @ApiPropertyOptional({ nullable: true, description: 'After the company discount, cents' })
  netUnitPriceCents: number | null;

  @ApiPropertyOptional({ nullable: true, description: 'Null when the supplier has no price' })
  totalCents: number | null;
}

export class SupplierQuoteDto {
  @ApiProperty({ type: SupplierDto })
  supplier: SupplierDto;

  @ApiProperty()
  discountPct: number;

  @ApiProperty()
  preferred: boolean;

  @ApiProperty({ type: [PricedLineDto] })
  lines: PricedLineDto[];

  @ApiProperty()
  listSubtotalCents: number;

  @ApiProperty()
  subtotalCents: number;

  @ApiProperty({
    type: [String],
    description: 'Catalog lines this supplier has no price for: the subtotal leaves them out',
  })
  missingLineIds: string[];
}
