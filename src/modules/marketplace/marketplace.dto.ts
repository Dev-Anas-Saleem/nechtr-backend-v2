import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';

import { PageQueryDto } from '../../common/http/pagination.dto.js';
import {
  ACCESSORY_KINDS,
  FIXTURE_TYPES,
  STOCK_STATUSES,
  type AccessoryKind,
  type FixtureType,
  type StockStatus,
} from '../../database/schema/index.js';
import { AccessoryDto } from '../catalog/accessories.dto.js';
import { BrandDto, FixtureDto } from '../catalog/catalog.dto.js';
import { OrderDto } from '../orders/orders.dto.js';
import { SupplierDto } from '../suppliers/suppliers.dto.js';

export const MARKETPLACE_ITEM_TYPES = ['fixture', 'accessory'] as const;
export type MarketplaceItemType = (typeof MARKETPLACE_ITEM_TYPES)[number];

export const MARKETPLACE_SORTS = ['name', 'price'] as const;
export type MarketplaceSort = (typeof MARKETPLACE_SORTS)[number];

const MAX_QUANTITY = 100_000;

/** `?flag=true` or `false`; anything else fails validation instead of counting as true. */
const queryBoolean = ({ value }: { value: unknown }): unknown =>
  value === 'true' ? true : value === 'false' ? false : value;

// ---- Browsing ----

export class MarketplaceQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ description: 'Matches name, model, brand, part number or nickname' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;

  @ApiPropertyOptional({ enum: MARKETPLACE_ITEM_TYPES })
  @IsOptional()
  @IsIn(MARKETPLACE_ITEM_TYPES)
  itemType?: MarketplaceItemType;

  @ApiPropertyOptional({ enum: FIXTURE_TYPES, description: 'Only fixtures of this type' })
  @IsOptional()
  @IsIn(FIXTURE_TYPES)
  fixtureType?: FixtureType;

  @ApiPropertyOptional({ enum: ACCESSORY_KINDS, description: 'Only accessories of this kind' })
  @IsOptional()
  @IsIn(ACCESSORY_KINDS)
  accessoryKind?: AccessoryKind;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  brandId?: string;

  @ApiPropertyOptional({ format: 'uuid', description: 'Only what this supplier sells' })
  @IsOptional()
  @IsUUID()
  supplierId?: string;

  @ApiPropertyOptional({ description: 'true: only suppliers the company already buys from' })
  @IsOptional()
  @Transform(queryBoolean)
  @IsBoolean()
  mySuppliers?: boolean;

  @ApiPropertyOptional({ description: 'true: only offers in stock (or low on stock)' })
  @IsOptional()
  @Transform(queryBoolean)
  @IsBoolean()
  inStock?: boolean;

  @ApiPropertyOptional({
    enum: MARKETPLACE_SORTS,
    default: 'name',
    description:
      "price: cheapest net price first, among offers in the company's own currency. Start again without a cursor when changing it.",
  })
  @IsOptional()
  @IsIn(MARKETPLACE_SORTS)
  sort?: MarketplaceSort;
}

export class OfferDto {
  @ApiProperty({ format: 'uuid', description: 'Put this in the cart' })
  id: string;

  @ApiProperty({ type: SupplierDto })
  supplier: SupplierDto;

  @ApiProperty({ description: 'The company buys here already; its discount is applied' })
  linked: boolean;

  @ApiProperty()
  preferred: boolean;

  @ApiProperty({ description: "The supplier's part number" })
  sku: string;

  @ApiProperty({ description: 'Per unit (per foot for wire), in cents' })
  listPriceCents: number;

  @ApiProperty()
  discountPct: number;

  @ApiProperty({ description: "After the company's discount, in cents" })
  netUnitPriceCents: number;

  @ApiProperty({ example: 'USD' })
  currency: string;

  @ApiProperty({ enum: STOCK_STATUSES })
  stockStatus: StockStatus;

  @ApiPropertyOptional({ nullable: true, description: 'Usual days to delivery' })
  leadTimeDays: number | null;

  @ApiProperty()
  minQuantity: number;

  @ApiProperty({ description: 'Sold in steps of this many units' })
  orderMultiple: number;
}

export class MarketplaceItemDto {
  @ApiProperty({ format: 'uuid', description: 'The fixture or accessory id' })
  id: string;

  @ApiProperty({ enum: MARKETPLACE_ITEM_TYPES })
  itemType: MarketplaceItemType;

  @ApiPropertyOptional({ type: FixtureDto, nullable: true })
  fixture: FixtureDto | null;

  @ApiPropertyOptional({ type: AccessoryDto, nullable: true })
  accessory: AccessoryDto | null;

  @ApiProperty({
    type: [OfferDto],
    description:
      "Best first: the company's currency, then the lowest net price, then suppliers it buys from",
  })
  offers: OfferDto[];
}

export class MarketplacePageDto {
  @ApiProperty({ type: [MarketplaceItemDto] })
  items: MarketplaceItemDto[];

  @ApiPropertyOptional({ nullable: true, type: String })
  nextCursor: string | null;
}

export class MarketplaceBrandDto {
  @ApiProperty({ type: BrandDto })
  brand: BrandDto;

  @ApiProperty({ description: 'Items for sale' })
  itemCount: number;

  @ApiProperty({ description: 'Suppliers that sell it' })
  supplierCount: number;
}

export class MarketplaceSupplierDto {
  @ApiProperty({ type: SupplierDto })
  supplier: SupplierDto;

  @ApiProperty({ description: 'The company buys here already' })
  linked: boolean;

  @ApiProperty()
  preferred: boolean;

  @ApiProperty()
  discountPct: number;

  @ApiProperty()
  itemCount: number;

  @ApiProperty({ type: [String], description: 'Names of the brands it sells' })
  brands: string[];
}

// ---- Cart ----

export class SetCartItemDto {
  @ApiProperty({
    minimum: 1,
    maximum: MAX_QUANTITY,
    description: 'The quantity to have in the cart (not how many more), so a retry is safe',
  })
  @IsInt()
  @Min(1)
  @Max(MAX_QUANTITY)
  quantity: number;
}

export const CART_PROBLEMS = ['unavailable', 'quantity'] as const;
export type CartProblem = (typeof CART_PROBLEMS)[number];

export class CartLineDto {
  @ApiProperty({ format: 'uuid' })
  offerId: string;

  @ApiProperty({ enum: MARKETPLACE_ITEM_TYPES })
  itemType: MarketplaceItemType;

  @ApiProperty({ format: 'uuid', description: 'The fixture or accessory id' })
  itemId: string;

  @ApiProperty()
  brandName: string;

  @ApiProperty()
  model: string;

  @ApiProperty()
  name: string;

  @ApiPropertyOptional({ nullable: true })
  imageUrl: string | null;

  @ApiProperty()
  sku: string;

  @ApiProperty()
  quantity: number;

  @ApiProperty({ enum: ['each', 'ft'] })
  unit: string;

  @ApiProperty({ description: "Today's net unit price, in cents" })
  unitPriceCents: number;

  @ApiPropertyOptional({
    nullable: true,
    description: 'The net price when it was put in the cart, if it has changed since',
  })
  previousUnitPriceCents: number | null;

  @ApiProperty()
  totalCents: number;

  @ApiProperty({ enum: STOCK_STATUSES })
  stockStatus: StockStatus;

  @ApiPropertyOptional({ nullable: true })
  leadTimeDays: number | null;

  @ApiPropertyOptional({
    enum: CART_PROBLEMS,
    nullable: true,
    description:
      'Fix before checkout. unavailable: no longer sold. quantity: the supplier does not sell this many; see suggestedQuantity.',
  })
  problem: CartProblem | null;

  @ApiPropertyOptional({ nullable: true })
  suggestedQuantity: number | null;
}

export class CartSupplierDto {
  @ApiProperty({ type: SupplierDto })
  supplier: SupplierDto;

  @ApiProperty()
  linked: boolean;

  @ApiProperty()
  discountPct: number;

  @ApiProperty({ type: [CartLineDto] })
  lines: CartLineDto[];

  @ApiProperty({ description: 'Leaves out lines that are no longer sold' })
  subtotalCents: number;

  @ApiProperty({
    description: "Cents missing to reach the supplier's minimum order; 0 when reached",
  })
  belowMinimumCents: number;
}

export class CartTotalDto {
  @ApiProperty({ example: 'USD' })
  currency: string;

  @ApiProperty()
  subtotalCents: number;
}

export class CartDto {
  @ApiProperty({ description: 'Send it with the checkout. 0 for a cart never used.' })
  version: number;

  @ApiProperty({ description: 'Lines in the cart' })
  lineCount: number;

  @ApiProperty({ type: [CartSupplierDto], description: 'One order each at checkout, by name' })
  suppliers: CartSupplierDto[];

  @ApiProperty({ type: [CartTotalDto], description: 'One per currency' })
  totals: CartTotalDto[];
}

export class CheckoutDto {
  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Client-made id; sending the same checkout again returns the orders it made',
  })
  @IsOptional()
  @IsUUID()
  id?: string;

  @ApiProperty({ description: "The cart's version. A stale version returns 409." })
  @IsInt()
  @Min(0)
  version: number;

  @ApiPropertyOptional({
    format: 'uuid',
    nullable: true,
    description: 'The project it is for. Without one, the orders are for shop stock.',
  })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsUUID()
  projectId?: string | null;

  @ApiPropertyOptional({
    type: [String],
    format: 'uuid',
    description: 'Check out only these suppliers; the rest stays in the cart',
  })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @IsUUID(undefined, { each: true })
  supplierIds?: string[];

  @ApiPropertyOptional({
    maxLength: 500,
    nullable: true,
    description: "Defaults to the job site, or the company's address for shop stock",
  })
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

  @ApiPropertyOptional({ maxLength: 2000, nullable: true, description: 'Printed on each order' })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(2000)
  notes?: string | null;
}

export class CheckoutResultDto {
  @ApiProperty({ format: 'uuid' })
  checkoutId: string;

  @ApiProperty({ type: [OrderDto], description: 'One draft per supplier, to review and send' })
  orders: OrderDto[];

  @ApiProperty({ type: CartDto, description: 'What is left in the cart' })
  cart: CartDto;
}
