import { ApiProperty, ApiPropertyOptional, OmitType, PartialType } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';

import { PageQueryDto } from '../../common/http/pagination.dto.js';
import {
  ACCESSORY_KINDS,
  ACCESSORY_UNITS,
  type AccessoryKind,
  type AccessoryUnit,
} from '../../database/schema/index.js';

export class CreateAccessoryDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  brandId: string;

  @ApiProperty({ example: 'LR-TX-300', description: 'Model or part number', maxLength: 100 })
  @IsString()
  @Length(1, 100)
  model: string;

  @ApiProperty({ example: '300 W stainless transformer', maxLength: 200 })
  @IsString()
  @Length(1, 200)
  name: string;

  @ApiProperty({ enum: ACCESSORY_KINDS })
  @IsIn(ACCESSORY_KINDS)
  kind: AccessoryKind;

  @ApiPropertyOptional({ enum: ACCESSORY_UNITS, default: 'each' })
  @IsOptional()
  @IsIn(ACCESSORY_UNITS)
  unit?: AccessoryUnit;

  @ApiPropertyOptional({ example: 300, nullable: true, description: 'Transformers: rated watts' })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsInt()
  @Min(1)
  capacityW?: number | null;

  @ApiPropertyOptional({
    example: [12, 13, 14, 15],
    nullable: true,
    type: [Number],
    description: 'Transformers: secondary taps in volts',
  })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(24)
  @IsInt({ each: true })
  @Min(1, { each: true })
  @Max(30, { each: true })
  tapsV?: number[] | null;

  @ApiPropertyOptional({
    example: 12,
    nullable: true,
    enum: [6, 8, 10, 12, 14, 16, 18],
    description: 'Wire: size in AWG',
  })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsIn([6, 8, 10, 12, 14, 16, 18])
  gaugeAwg?: number | null;

  @ApiPropertyOptional({
    example: 250,
    nullable: true,
    description: 'Sold in packs of this many units (a 250 ft spool)',
  })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsInt()
  @Min(1)
  packSize?: number | null;

  @ApiPropertyOptional({
    example: 120,
    nullable: true,
    minimum: 0,
    maximum: 1200,
    description: "The manufacturer's warranty in months (lifetime: 1200)",
  })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsInt()
  @Min(0)
  @Max(1200)
  warrantyMonths?: number | null;

  @ApiPropertyOptional({ nullable: true, maxLength: 2000 })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string | null;

  @ApiPropertyOptional({ type: [String], example: ['300 watt transformer'] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @Length(1, 60, { each: true })
  aliases?: string[];

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  active?: boolean;
}

export class UpdateAccessoryDto extends PartialType(
  OmitType(CreateAccessoryDto, ['brandId'] as const),
) {
  @ApiProperty({ description: 'The version you last read. A stale version returns 409.' })
  @IsInt()
  @Min(1)
  version: number;
}

export class AccessoryQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ description: 'Matches name or model number' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;

  @ApiPropertyOptional({ enum: ACCESSORY_KINDS })
  @IsOptional()
  @IsIn(ACCESSORY_KINDS)
  kind?: AccessoryKind;
}

export class AdminAccessoryQueryDto extends AccessoryQueryDto {
  @ApiPropertyOptional({ description: 'Include retired accessories', default: false })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  includeInactive?: boolean;
}

class AccessoryBrandRefDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;
}

export class AccessoryDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ type: AccessoryBrandRefDto })
  brand: AccessoryBrandRefDto;

  @ApiProperty()
  model: string;

  @ApiProperty()
  name: string;

  @ApiProperty({ enum: ACCESSORY_KINDS })
  kind: AccessoryKind;

  @ApiProperty({ enum: ACCESSORY_UNITS })
  unit: AccessoryUnit;

  @ApiPropertyOptional({ nullable: true })
  capacityW: number | null;

  @ApiPropertyOptional({ nullable: true, type: [Number] })
  tapsV: number[] | null;

  @ApiPropertyOptional({ nullable: true })
  gaugeAwg: number | null;

  @ApiPropertyOptional({ nullable: true })
  packSize: number | null;

  @ApiPropertyOptional({ nullable: true, description: "Manufacturer's warranty, months" })
  warrantyMonths: number | null;

  @ApiPropertyOptional({ nullable: true })
  description: string | null;

  @ApiProperty({ type: [String] })
  aliases: string[];

  @ApiProperty()
  active: boolean;

  @ApiProperty()
  version: number;
}

export class AccessoryPageDto {
  @ApiProperty({ type: [AccessoryDto] })
  items: AccessoryDto[];

  @ApiPropertyOptional({ nullable: true })
  nextCursor: string | null;
}
