import { ApiProperty, ApiPropertyOptional, OmitType, PartialType } from '@nestjs/swagger';
import {
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';

import { BEAM_TYPES, FIXTURE_TYPES } from '../../database/schema/index.js';

export class CreatePlacementDto {
  @ApiPropertyOptional({ format: 'uuid', description: 'Client-made UUID v7 for offline edits' })
  @IsOptional()
  @IsUUID()
  id?: string;

  @ApiProperty({ format: 'uuid', description: 'A fixture from the catalog' })
  @IsUUID()
  fixtureId: string;

  @ApiProperty({ minimum: 0, maximum: 1, example: 0.42, description: 'Fraction of photo width' })
  @IsNumber()
  @Min(0)
  @Max(1)
  x: number;

  @ApiProperty({ minimum: 0, maximum: 1, example: 0.77, description: 'Fraction of photo height' })
  @IsNumber()
  @Min(0)
  @Max(1)
  y: number;

  @ApiPropertyOptional({
    minimum: 0,
    maximum: 359,
    nullable: true,
    description: 'Beam direction, degrees clockwise from straight up on the photo',
  })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsInt()
  @Min(0)
  @Max(359)
  aimDeg?: number | null;

  @ApiPropertyOptional({ minimum: 0, maximum: 1, nullable: true })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsNumber()
  @Min(0)
  @Max(1)
  intensity?: number | null;

  @ApiPropertyOptional({ example: 'Oak uplight', nullable: true, maxLength: 100 })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  label?: string | null;
}

export class UpdatePlacementDto extends PartialType(OmitType(CreatePlacementDto, ['id'] as const)) {
  @ApiProperty({ description: 'The version you last read. A stale version returns 409.' })
  @IsInt()
  @Min(1)
  version: number;
}

class PlacedFixtureDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  brandName: string;

  @ApiProperty()
  model: string;

  @ApiProperty()
  name: string;

  @ApiProperty({ enum: FIXTURE_TYPES })
  fixtureType: string;

  @ApiPropertyOptional({ enum: BEAM_TYPES, nullable: true })
  beamType: string | null;

  @ApiProperty({ description: 'False when the fixture has since been retired from the catalog' })
  active: boolean;
}

export class PlacementDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'uuid' })
  sceneId: string;

  @ApiProperty({ type: PlacedFixtureDto })
  fixture: PlacedFixtureDto;

  @ApiProperty()
  x: number;

  @ApiProperty()
  y: number;

  @ApiPropertyOptional({ nullable: true })
  aimDeg: number | null;

  @ApiPropertyOptional({ nullable: true })
  intensity: number | null;

  @ApiPropertyOptional({ nullable: true })
  label: string | null;

  @ApiProperty()
  version: number;

  @ApiProperty()
  updatedAt: Date;
}
