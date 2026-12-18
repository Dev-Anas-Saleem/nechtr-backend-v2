import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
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

import { BOM_ITEM_TYPES, BOM_LINE_SOURCES } from '../../database/schema/index.js';
import { FixtureRefDto } from './bom.dto.js';
import { AccessoryRefDto } from './bundle-rules.dto.js';

export class CreateBomDto {
  @ApiPropertyOptional({ format: 'uuid', description: 'Client-made UUID v7 for offline edits' })
  @IsOptional()
  @IsUUID()
  id?: string;

  @ApiPropertyOptional({ example: 'Front yard, option A', maxLength: 120, default: 'Parts list' })
  @IsOptional()
  @IsString()
  @Length(1, 120)
  name?: string;

  @ApiPropertyOptional({ nullable: true, maxLength: 2000 })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string | null;

  @ApiPropertyOptional({
    default: true,
    description: "Start with the fixtures placed on the project's scenes, plus bundle rules",
  })
  @IsOptional()
  @IsBoolean()
  fromDesign?: boolean;
}

export class UpdateBomDto {
  @ApiPropertyOptional({ maxLength: 120 })
  @IsOptional()
  @IsString()
  @Length(1, 120)
  name?: string;

  @ApiPropertyOptional({ nullable: true, maxLength: 2000 })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(2000)
  notes?: string | null;

  @ApiProperty({ description: 'The version you last read. A stale version returns 409.' })
  @IsInt()
  @Min(1)
  version: number;
}

export class CreateBomLineDto {
  @ApiPropertyOptional({ format: 'uuid', description: 'Client-made UUID v7 for offline edits' })
  @IsOptional()
  @IsUUID()
  id?: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Give exactly one of fixtureId, accessoryId or description',
  })
  @IsOptional()
  @IsUUID()
  fixtureId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  accessoryId?: string;

  @ApiPropertyOptional({
    example: 'Trenching, 40 ft',
    maxLength: 200,
    description: 'A custom line',
  })
  @IsOptional()
  @IsString()
  @Length(1, 200)
  description?: string;

  @ApiProperty({ minimum: 1, example: 4 })
  @IsInt()
  @Min(1)
  @Max(100000)
  quantity: number;

  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;
}

export class UpdateBomLineDto {
  @ApiPropertyOptional({
    minimum: 0,
    description: 'A bundle line you change becomes manual and overrides its rule; 0 drops it',
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100000)
  quantity?: number;

  @ApiPropertyOptional({ nullable: true, maxLength: 500 })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(500)
  notes?: string | null;

  @ApiProperty({ description: 'The version you last read. A stale version returns 409.' })
  @IsInt()
  @Min(1)
  version: number;
}

export class BomLineDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: BOM_ITEM_TYPES })
  itemType: string;

  @ApiPropertyOptional({ type: FixtureRefDto, nullable: true })
  fixture: FixtureRefDto | null;

  @ApiPropertyOptional({ type: AccessoryRefDto, nullable: true })
  accessory: AccessoryRefDto | null;

  @ApiPropertyOptional({ nullable: true })
  description: string | null;

  @ApiProperty()
  quantity: number;

  @ApiProperty({ enum: ['each', 'ft'] })
  unit: string;

  @ApiProperty({ enum: BOM_LINE_SOURCES })
  source: string;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  ruleId: string | null;

  @ApiPropertyOptional({ nullable: true, example: '1 per fixture × 12 fixtures' })
  explanation: string | null;

  @ApiPropertyOptional({ nullable: true })
  notes: string | null;

  @ApiProperty()
  version: number;
}

export class BomSummaryDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'uuid' })
  projectId: string;

  @ApiProperty()
  name: string;

  @ApiPropertyOptional({ nullable: true })
  notes: string | null;

  @ApiPropertyOptional({ nullable: true })
  designSyncedAt: Date | null;

  @ApiProperty()
  updatedAt: Date;

  @ApiProperty()
  version: number;
}

export class BomDto extends BomSummaryDto {
  @ApiProperty({
    type: [BomLineDto],
    description: 'Fixtures, then accessories, then custom lines, each by name',
  })
  lines: BomLineDto[];
}

export class BomPricingQueryDto {
  @ApiPropertyOptional({
    format: 'uuid',
    description: 'One supplier. Leave out for every supplier the company buys from.',
  })
  @IsOptional()
  @IsUUID()
  supplierId?: string;
}
