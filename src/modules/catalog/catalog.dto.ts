import { ApiProperty, ApiPropertyOptional, OmitType, PartialType } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUrl,
  IsUUID,
  Length,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

import { PageQueryDto } from '../../common/http/pagination.dto.js';
import {
  BEAM_TYPES,
  FIXTURE_TYPES,
  type BeamType,
  type FixtureType,
} from '../../database/schema/index.js';

// ---- Brands ----

export class CreateBrandDto {
  @ApiProperty({ example: 'Lumen Ridge', maxLength: 120 })
  @IsString()
  @Length(1, 120)
  name: string;

  @ApiPropertyOptional({ example: 'https://lumenridge.example', nullable: true })
  @IsOptional()
  @IsUrl({ require_protocol: true })
  website?: string | null;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  active?: boolean;
}

export class UpdateBrandDto extends PartialType(CreateBrandDto) {
  @ApiProperty({ description: 'The version you last read. A stale version returns 409.' })
  @IsInt()
  @Min(1)
  version: number;
}

export class BrandDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;

  @ApiPropertyOptional({ nullable: true })
  website: string | null;

  @ApiProperty()
  active: boolean;

  @ApiProperty()
  version: number;
}

// ---- Fixtures ----

export class RenderHintsDto {
  @ApiPropertyOptional({ example: 'warm white', maxLength: 50 })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  lightColor?: string;

  @ApiPropertyOptional({ minimum: 0, maximum: 1, example: 0.7 })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(1)
  intensity?: number;

  @ApiPropertyOptional({ example: 'soft pool of light on the path', maxLength: 300 })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  prompt?: string;
}

export class CreateFixtureDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  brandId: string;

  @ApiProperty({ example: 'LR-PATH-200', description: 'Model or part number', maxLength: 100 })
  @IsString()
  @Length(1, 100)
  model: string;

  @ApiProperty({ example: 'Mushroom path light', maxLength: 200 })
  @IsString()
  @Length(1, 200)
  name: string;

  @ApiProperty({ enum: FIXTURE_TYPES })
  @IsIn(FIXTURE_TYPES)
  fixtureType: FixtureType;

  @ApiPropertyOptional({ enum: BEAM_TYPES, nullable: true })
  @IsOptional()
  @IsIn(BEAM_TYPES)
  beamType?: BeamType | null;

  @ApiPropertyOptional({ example: 60, minimum: 1, maximum: 360, nullable: true })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(360)
  beamAngleDeg?: number | null;

  @ApiPropertyOptional({ example: 180, nullable: true })
  @IsOptional()
  @IsInt()
  @Min(0)
  lumens?: number | null;

  @ApiPropertyOptional({ example: 3.5, nullable: true })
  @IsOptional()
  @IsNumber()
  @Min(0)
  wattage?: number | null;

  @ApiPropertyOptional({ example: 2700, minimum: 1000, maximum: 10000, nullable: true })
  @IsOptional()
  @IsInt()
  @Min(1000)
  @Max(10000)
  colorTempK?: number | null;

  @ApiPropertyOptional({ example: '12V AC/DC', nullable: true, maxLength: 50 })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  voltage?: string | null;

  @ApiPropertyOptional({
    example: 9,
    nullable: true,
    description: 'Lowest supply voltage the fixture is rated for. Null uses company defaults.',
  })
  @IsOptional()
  @IsNumber()
  @Min(1)
  @Max(30)
  minVoltage?: number | null;

  @ApiPropertyOptional({ example: 15, nullable: true, description: 'Highest rated voltage' })
  @IsOptional()
  @IsNumber()
  @Min(1)
  @Max(30)
  maxVoltage?: number | null;

  @ApiPropertyOptional({ example: 'Bronze', nullable: true, maxLength: 50 })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  finish?: string | null;

  @ApiPropertyOptional({ example: 'IP67', nullable: true, maxLength: 10 })
  @IsOptional()
  @IsString()
  @MaxLength(10)
  ipRating?: string | null;

  @ApiPropertyOptional({
    example: 180,
    nullable: true,
    minimum: 0,
    maximum: 1200,
    description: "The manufacturer's warranty in months (lifetime: 1200)",
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1200)
  warrantyMonths?: number | null;

  @ApiPropertyOptional({ nullable: true, maxLength: 2000 })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsUrl({ require_protocol: true })
  imageUrl?: string | null;

  @ApiPropertyOptional({ type: RenderHintsDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => RenderHintsDto)
  renderHints?: RenderHintsDto;

  @ApiPropertyOptional({
    type: [String],
    example: ['bullet', 'brass bullet'],
    description: 'Other names contractors use for it. Stored normalized; replaces the whole list.',
  })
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

export class UpdateFixtureDto extends PartialType(
  OmitType(CreateFixtureDto, ['brandId'] as const),
) {
  @ApiProperty({ description: 'The version you last read. A stale version returns 409.' })
  @IsInt()
  @Min(1)
  version: number;
}

export class FixtureQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ description: 'Matches name or model number' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  brandId?: string;

  @ApiPropertyOptional({ enum: FIXTURE_TYPES })
  @IsOptional()
  @IsIn(FIXTURE_TYPES)
  fixtureType?: FixtureType;

  @ApiPropertyOptional({ enum: BEAM_TYPES })
  @IsOptional()
  @IsIn(BEAM_TYPES)
  beamType?: BeamType;
}

export class AdminFixtureQueryDto extends FixtureQueryDto {
  @ApiPropertyOptional({ description: 'Include retired fixtures and brands', default: false })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  includeInactive?: boolean;
}

class FixtureBrandRefDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;
}

export class FixtureDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ type: FixtureBrandRefDto })
  brand: FixtureBrandRefDto;

  @ApiProperty()
  model: string;

  @ApiProperty()
  name: string;

  @ApiProperty({ enum: FIXTURE_TYPES })
  fixtureType: FixtureType;

  @ApiPropertyOptional({ enum: BEAM_TYPES, nullable: true })
  beamType: BeamType | null;

  @ApiPropertyOptional({ nullable: true })
  beamAngleDeg: number | null;

  @ApiPropertyOptional({ nullable: true })
  lumens: number | null;

  @ApiPropertyOptional({ nullable: true })
  wattage: number | null;

  @ApiPropertyOptional({ nullable: true })
  colorTempK: number | null;

  @ApiPropertyOptional({ nullable: true })
  voltage: string | null;

  @ApiPropertyOptional({ nullable: true })
  minVoltage: number | null;

  @ApiPropertyOptional({ nullable: true })
  maxVoltage: number | null;

  @ApiPropertyOptional({ nullable: true })
  finish: string | null;

  @ApiPropertyOptional({ nullable: true })
  ipRating: string | null;

  @ApiPropertyOptional({ nullable: true, description: "Manufacturer's warranty, months" })
  warrantyMonths: number | null;

  @ApiPropertyOptional({ nullable: true })
  description: string | null;

  @ApiPropertyOptional({ nullable: true })
  imageUrl: string | null;

  @ApiProperty({ type: RenderHintsDto })
  renderHints: RenderHintsDto;

  @ApiProperty({ type: [String] })
  aliases: string[];

  @ApiProperty()
  active: boolean;

  @ApiProperty()
  version: number;
}

export class FixturePageDto {
  @ApiProperty({ type: [FixtureDto] })
  items: FixtureDto[];

  @ApiPropertyOptional({ nullable: true })
  nextCursor: string | null;
}
