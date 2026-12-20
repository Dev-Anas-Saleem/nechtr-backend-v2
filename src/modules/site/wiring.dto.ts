import { ApiProperty, ApiPropertyOptional, OmitType, PartialType } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';

import { WIRE_GAUGES, type WireGauge } from '../../database/schema/index.js';

const notNull = (_: unknown, value: unknown) => value !== null;

export class CreateTransformerDto {
  @ApiPropertyOptional({ format: 'uuid', description: 'Client-made UUID v7' })
  @IsOptional()
  @IsUUID()
  id?: string;

  @ApiProperty({ example: 'T1 by the garage', maxLength: 100 })
  @IsString()
  @MaxLength(100)
  label: string;

  @ApiPropertyOptional({
    format: 'uuid',
    nullable: true,
    description: 'A catalog transformer. Its capacity and taps are used unless you send them.',
  })
  @IsOptional()
  @ValidateIf(notNull)
  @IsUUID()
  accessoryId?: string | null;

  @ApiPropertyOptional({
    example: 300,
    description: 'Rated watts. Needed when no catalog transformer is chosen.',
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(10000)
  capacityW?: number;

  @ApiPropertyOptional({ example: [12, 13, 14, 15], type: [Number] })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(24)
  @IsInt({ each: true })
  @Min(1, { each: true })
  @Max(30, { each: true })
  tapsV?: number[];

  @ApiPropertyOptional({ format: 'uuid', nullable: true, description: 'What it plugs into' })
  @IsOptional()
  @ValidateIf(notNull)
  @IsUUID()
  powerSourceId?: string | null;

  @ApiPropertyOptional({ nullable: true, maxLength: 500 })
  @IsOptional()
  @ValidateIf(notNull)
  @IsString()
  @MaxLength(500)
  location?: string | null;

  @ApiPropertyOptional({ nullable: true, maxLength: 5000 })
  @IsOptional()
  @ValidateIf(notNull)
  @IsString()
  @MaxLength(5000)
  notes?: string | null;
}

export class UpdateTransformerDto extends PartialType(
  OmitType(CreateTransformerDto, ['id'] as const),
) {
  @ApiProperty({ description: 'The version you last read. A stale version returns 409.' })
  @IsInt()
  @Min(1)
  version: number;
}

export class WireRunFixtureInputDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  fixtureId: string;

  @ApiPropertyOptional({ default: 1, description: 'Fixtures at this point' })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100)
  quantity?: number;

  @ApiProperty({
    example: 25,
    description:
      'Feet of cable from the previous point on the run (the first from the transformer)',
  })
  @IsNumber()
  @Min(0)
  @Max(5000)
  distanceFt: number;

  @ApiPropertyOptional({
    default: 0,
    description: 'Feet of branch from the run to the fixture, as from a hub',
  })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(1000)
  legFt?: number;

  @ApiPropertyOptional({ nullable: true, maxLength: 100, example: 'Oak uplight 1' })
  @IsOptional()
  @ValidateIf(notNull)
  @IsString()
  @MaxLength(100)
  label?: string | null;
}

export class CreateWireRunDto {
  @ApiPropertyOptional({ format: 'uuid', description: 'Client-made UUID v7' })
  @IsOptional()
  @IsUUID()
  id?: string;

  @ApiProperty({ example: 'Front walk', maxLength: 100 })
  @IsString()
  @MaxLength(100)
  label: string;

  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  transformerId: string;

  @ApiPropertyOptional({ enum: WIRE_GAUGES, default: 12, description: 'AWG; lower is thicker' })
  @IsOptional()
  @IsIn(WIRE_GAUGES)
  gaugeAwg?: WireGauge;

  @ApiPropertyOptional({
    nullable: true,
    example: 13,
    description: "One of the transformer's taps. Null lets the check suggest one.",
  })
  @IsOptional()
  @ValidateIf(notNull)
  @IsInt()
  @Min(1)
  @Max(30)
  tapV?: number | null;

  @ApiPropertyOptional({
    type: [WireRunFixtureInputDto],
    description: 'In order from the transformer. Replaces the whole list when sent.',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => WireRunFixtureInputDto)
  fixtures?: WireRunFixtureInputDto[];

  @ApiPropertyOptional({ nullable: true, maxLength: 5000 })
  @IsOptional()
  @ValidateIf(notNull)
  @IsString()
  @MaxLength(5000)
  notes?: string | null;
}

export class UpdateWireRunDto extends PartialType(OmitType(CreateWireRunDto, ['id'] as const)) {
  @ApiProperty({ description: 'The version you last read. A stale version returns 409.' })
  @IsInt()
  @Min(1)
  version: number;
}

export class TransformerDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  label: string;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  accessoryId: string | null;

  @ApiPropertyOptional({ nullable: true, example: 'Acme Lighting TR-300' })
  accessoryName: string | null;

  @ApiProperty()
  capacityW: number;

  @ApiProperty({ type: [Number] })
  tapsV: number[];

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  powerSourceId: string | null;

  @ApiPropertyOptional({ nullable: true })
  location: string | null;

  @ApiPropertyOptional({ nullable: true })
  notes: string | null;

  @ApiProperty()
  version: number;

  @ApiProperty()
  createdAt: Date;

  @ApiProperty()
  updatedAt: Date;
}

export class WireRunFixtureDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'uuid' })
  fixtureId: string;

  @ApiProperty({ example: 'Acme Lighting PL-100' })
  fixtureName: string;

  @ApiPropertyOptional({ nullable: true })
  wattage: number | null;

  @ApiProperty()
  quantity: number;

  @ApiProperty()
  distanceFt: number;

  @ApiProperty()
  legFt: number;

  @ApiPropertyOptional({ nullable: true })
  label: string | null;

  @ApiPropertyOptional({
    format: 'uuid',
    nullable: true,
    description:
      'The lighting plan fixture this entry was measured from, when synced from the plan',
  })
  planFixtureId: string | null;
}

export class WireRunDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  label: string;

  @ApiProperty({ format: 'uuid' })
  transformerId: string;

  @ApiProperty({ enum: WIRE_GAUGES })
  gaugeAwg: WireGauge;

  @ApiPropertyOptional({ nullable: true })
  tapV: number | null;

  @ApiProperty({ type: [WireRunFixtureDto], description: 'In order from the transformer' })
  fixtures: WireRunFixtureDto[];

  @ApiProperty({ description: 'Cable on the run, legs included, in feet' })
  cableFt: number;

  @ApiProperty({ description: 'Fixture watts on the run' })
  totalWatts: number;

  @ApiPropertyOptional({ nullable: true })
  notes: string | null;

  @ApiProperty()
  version: number;

  @ApiProperty()
  createdAt: Date;

  @ApiProperty()
  updatedAt: Date;
}
