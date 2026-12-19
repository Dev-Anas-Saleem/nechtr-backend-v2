import { ApiProperty, ApiPropertyOptional, OmitType, PartialType } from '@nestjs/swagger';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsISO8601,
  IsNumber,
  IsOptional,
  IsPositive,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';

import {
  POWER_SOURCE_KINDS,
  SOIL_TYPES,
  SURVEY_AREA_KINDS,
  SURVEY_STATUSES,
  type PowerSourceKind,
  type SoilType,
  type SurveyAreaKind,
  type SurveyStatus,
} from '../../database/schema/index.js';
import { TransformerDto, WireRunDto } from './wiring.dto.js';

const notNull = (_: unknown, value: unknown) => value !== null;

export class CreateSurveyDto {
  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Client-made UUID v7 for surveys started offline.',
  })
  @IsOptional()
  @IsUUID()
  id?: string;

  @ApiPropertyOptional({ example: '2026-12-19', nullable: true, description: 'Day of the visit' })
  @IsOptional()
  @ValidateIf(notNull)
  @IsISO8601({ strict: true })
  visitDate?: string | null;

  @ApiPropertyOptional({ enum: SOIL_TYPES, nullable: true })
  @IsOptional()
  @ValidateIf(notNull)
  @IsIn(SOIL_TYPES)
  soilType?: SoilType | null;

  @ApiPropertyOptional({ nullable: true, description: 'Sprinkler lines to dig around' })
  @IsOptional()
  @ValidateIf(notNull)
  @IsBoolean()
  hasIrrigation?: boolean | null;

  @ApiPropertyOptional({ nullable: true, maxLength: 5000, example: 'Oak roots along the walk' })
  @IsOptional()
  @ValidateIf(notNull)
  @IsString()
  @MaxLength(5000)
  obstacles?: string | null;

  @ApiPropertyOptional({ nullable: true, maxLength: 5000 })
  @IsOptional()
  @ValidateIf(notNull)
  @IsString()
  @MaxLength(5000)
  existingLighting?: string | null;

  @ApiPropertyOptional({ nullable: true, maxLength: 5000, example: 'Side gate code 4412, dog' })
  @IsOptional()
  @ValidateIf(notNull)
  @IsString()
  @MaxLength(5000)
  accessNotes?: string | null;

  @ApiPropertyOptional({ nullable: true, maxLength: 10000 })
  @IsOptional()
  @ValidateIf(notNull)
  @IsString()
  @MaxLength(10000)
  notes?: string | null;
}

export class UpdateSurveyDto extends PartialType(OmitType(CreateSurveyDto, ['id'] as const)) {
  @ApiPropertyOptional({
    enum: SURVEY_STATUSES,
    description: 'completed marks the visit done; in_progress reopens it',
  })
  @IsOptional()
  @IsIn(SURVEY_STATUSES)
  status?: SurveyStatus;

  @ApiProperty({ description: 'The version you last read. A stale version returns 409.' })
  @IsInt()
  @Min(1)
  version: number;
}

export class CreateSurveyAreaDto {
  @ApiPropertyOptional({ format: 'uuid', description: 'Client-made UUID v7' })
  @IsOptional()
  @IsUUID()
  id?: string;

  @ApiProperty({ example: 'Front walk', maxLength: 100 })
  @IsString()
  @MaxLength(100)
  name: string;

  @ApiProperty({ enum: SURVEY_AREA_KINDS })
  @IsIn(SURVEY_AREA_KINDS)
  kind: SurveyAreaKind;

  @ApiPropertyOptional({ nullable: true, example: 42, description: 'Feet' })
  @IsOptional()
  @ValidateIf(notNull)
  @IsNumber()
  @IsPositive()
  @Max(10000)
  lengthFt?: number | null;

  @ApiPropertyOptional({ nullable: true, example: 4, description: 'Feet' })
  @IsOptional()
  @ValidateIf(notNull)
  @IsNumber()
  @IsPositive()
  @Max(10000)
  widthFt?: number | null;

  @ApiPropertyOptional({ nullable: true, description: 'Feet; walls and trees' })
  @IsOptional()
  @ValidateIf(notNull)
  @IsNumber()
  @IsPositive()
  @Max(1000)
  heightFt?: number | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true, description: "A file of the project's" })
  @IsOptional()
  @ValidateIf(notNull)
  @IsUUID()
  photoMediaId?: string | null;

  @ApiPropertyOptional({ nullable: true, maxLength: 5000 })
  @IsOptional()
  @ValidateIf(notNull)
  @IsString()
  @MaxLength(5000)
  notes?: string | null;
}

export class UpdateSurveyAreaDto extends PartialType(
  OmitType(CreateSurveyAreaDto, ['id'] as const),
) {
  @ApiProperty({ description: 'The version you last read. A stale version returns 409.' })
  @IsInt()
  @Min(1)
  version: number;
}

export class CreatePowerSourceDto {
  @ApiPropertyOptional({ format: 'uuid', description: 'Client-made UUID v7' })
  @IsOptional()
  @IsUUID()
  id?: string;

  @ApiProperty({ example: 'Garage outlet', maxLength: 100 })
  @IsString()
  @MaxLength(100)
  label: string;

  @ApiProperty({ enum: POWER_SOURCE_KINDS })
  @IsIn(POWER_SOURCE_KINDS)
  kind: PowerSourceKind;

  @ApiPropertyOptional({ nullable: true, maxLength: 500, example: 'Left of the garage door' })
  @IsOptional()
  @ValidateIf(notNull)
  @IsString()
  @MaxLength(500)
  location?: string | null;

  @ApiPropertyOptional({ default: 120, description: 'Line voltage' })
  @IsOptional()
  @IsInt()
  @Min(100)
  @Max(480)
  voltage?: number;

  @ApiPropertyOptional({ nullable: true, example: 20 })
  @IsOptional()
  @ValidateIf(notNull)
  @IsInt()
  @Min(1)
  @Max(400)
  circuitAmps?: number | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @ValidateIf(notNull)
  @IsBoolean()
  gfci?: boolean | null;

  @ApiPropertyOptional({ nullable: true, description: 'Nothing else on the circuit' })
  @IsOptional()
  @ValidateIf(notNull)
  @IsBoolean()
  dedicatedCircuit?: boolean | null;

  @ApiPropertyOptional({ nullable: true, description: 'Has an in-use (bubble) cover' })
  @IsOptional()
  @ValidateIf(notNull)
  @IsBoolean()
  weatherproofCover?: boolean | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true, description: "A file of the project's" })
  @IsOptional()
  @ValidateIf(notNull)
  @IsUUID()
  photoMediaId?: string | null;

  @ApiPropertyOptional({ nullable: true, maxLength: 5000 })
  @IsOptional()
  @ValidateIf(notNull)
  @IsString()
  @MaxLength(5000)
  notes?: string | null;
}

export class UpdatePowerSourceDto extends PartialType(
  OmitType(CreatePowerSourceDto, ['id'] as const),
) {
  @ApiProperty({ description: 'The version you last read. A stale version returns 409.' })
  @IsInt()
  @Min(1)
  version: number;
}

export class SurveyAreaDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;

  @ApiProperty({ enum: SURVEY_AREA_KINDS })
  kind: SurveyAreaKind;

  @ApiPropertyOptional({ nullable: true })
  lengthFt: number | null;

  @ApiPropertyOptional({ nullable: true })
  widthFt: number | null;

  @ApiPropertyOptional({ nullable: true })
  heightFt: number | null;

  @ApiPropertyOptional({ nullable: true, description: 'Length × width, when both are set' })
  areaSqFt: number | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  photoMediaId: string | null;

  @ApiPropertyOptional({ nullable: true })
  notes: string | null;

  @ApiProperty()
  version: number;

  @ApiProperty()
  createdAt: Date;

  @ApiProperty()
  updatedAt: Date;
}

export class PowerSourceDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  label: string;

  @ApiProperty({ enum: POWER_SOURCE_KINDS })
  kind: PowerSourceKind;

  @ApiPropertyOptional({ nullable: true })
  location: string | null;

  @ApiProperty()
  voltage: number;

  @ApiPropertyOptional({ nullable: true })
  circuitAmps: number | null;

  @ApiPropertyOptional({ nullable: true })
  gfci: boolean | null;

  @ApiPropertyOptional({ nullable: true })
  dedicatedCircuit: boolean | null;

  @ApiPropertyOptional({ nullable: true })
  weatherproofCover: boolean | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  photoMediaId: string | null;

  @ApiPropertyOptional({ nullable: true })
  notes: string | null;

  @ApiProperty()
  version: number;

  @ApiProperty()
  createdAt: Date;

  @ApiProperty()
  updatedAt: Date;
}

export class SurveyDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'uuid' })
  projectId: string;

  @ApiProperty({ enum: SURVEY_STATUSES })
  status: SurveyStatus;

  @ApiPropertyOptional({ nullable: true, example: '2026-12-19' })
  visitDate: string | null;

  @ApiPropertyOptional({ enum: SOIL_TYPES, nullable: true })
  soilType: SoilType | null;

  @ApiPropertyOptional({ nullable: true })
  hasIrrigation: boolean | null;

  @ApiPropertyOptional({ nullable: true })
  obstacles: string | null;

  @ApiPropertyOptional({ nullable: true })
  existingLighting: string | null;

  @ApiPropertyOptional({ nullable: true })
  accessNotes: string | null;

  @ApiPropertyOptional({ nullable: true })
  notes: string | null;

  @ApiPropertyOptional({ nullable: true })
  completedAt: Date | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  completedBy: string | null;

  @ApiProperty({ type: [SurveyAreaDto], description: 'Oldest first' })
  areas: SurveyAreaDto[];

  @ApiProperty({ type: [PowerSourceDto], description: 'Oldest first' })
  powerSources: PowerSourceDto[];

  @ApiProperty({ type: [TransformerDto], description: 'Oldest first' })
  transformers: TransformerDto[];

  @ApiProperty({ type: [WireRunDto], description: 'Oldest first' })
  wireRuns: WireRunDto[];

  @ApiProperty()
  version: number;

  @ApiProperty()
  createdAt: Date;

  @ApiProperty()
  updatedAt: Date;
}
