import { ApiProperty, ApiPropertyOptional, OmitType, PartialType } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsHexColor,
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

import {
  PLAN_BASE_KINDS,
  PLAN_MARKER_KINDS,
  type PlanBaseKind,
  type PlanMarkerKind,
} from '../../database/schema/index.js';

const notNull = (_: unknown, value: unknown) => value !== null;

/** Coordinates may stray past the drawing area a little (a run to the street). */
const COORDINATE_LIMIT = 1_000_000;

export class PointDto {
  @ApiProperty({ example: 120.5, description: 'Plan units from the left edge' })
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(-COORDINATE_LIMIT)
  @Max(COORDINATE_LIMIT)
  x: number;

  @ApiProperty({ example: 48, description: 'Plan units from the top edge' })
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(-COORDINATE_LIMIT)
  @Max(COORDINATE_LIMIT)
  y: number;
}

/** A line of known length drawn on the plan, to set the scale. */
export class ScaleLineDto {
  @ApiProperty({ type: PointDto })
  @ValidateNested()
  @Type(() => PointDto)
  a: PointDto;

  @ApiProperty({ type: PointDto })
  @ValidateNested()
  @Type(() => PointDto)
  b: PointDto;

  @ApiProperty({ example: 40, description: 'The real distance between a and b, in feet' })
  @IsNumber()
  @Min(0.1)
  @Max(100000)
  distanceFt: number;
}

export class CreatePlanDto {
  @ApiPropertyOptional({ format: 'uuid', description: 'Client-made UUID v7' })
  @IsOptional()
  @IsUUID()
  id?: string;

  @ApiPropertyOptional({
    enum: PLAN_BASE_KINDS,
    default: 'blank',
    description: 'blank grid, satellite image or site drawing',
  })
  @IsOptional()
  @IsIn(PLAN_BASE_KINDS)
  baseKind?: PlanBaseKind;

  @ApiPropertyOptional({
    format: 'uuid',
    nullable: true,
    description:
      'An uploaded image of this project (POST .../media/uploads) to draw over. Its pixels become ' +
      'plan units.',
  })
  @IsOptional()
  @ValidateIf(notNull)
  @IsUUID()
  baseMediaId?: string | null;

  @ApiPropertyOptional({
    example: 200,
    description: "Drawing width in plan units. Defaults to the image's width, or 200 (ft).",
  })
  @IsOptional()
  @IsNumber()
  @Min(1)
  @Max(100000)
  width?: number;

  @ApiPropertyOptional({
    example: 150,
    description: "Drawing height in plan units. Defaults to the image's height, or 150 (ft).",
  })
  @IsOptional()
  @IsNumber()
  @Min(1)
  @Max(100000)
  height?: number;

  @ApiPropertyOptional({ example: 0.12, default: 1, description: 'Feet per plan unit' })
  @IsOptional()
  @IsNumber()
  @Min(0.0001)
  @Max(1000)
  feetPerUnit?: number;

  @ApiPropertyOptional({
    type: ScaleLineDto,
    description: 'Instead of feetPerUnit: a line of known length on the plan',
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => ScaleLineDto)
  scale?: ScaleLineDto;

  @ApiPropertyOptional({
    nullable: true,
    example: 0,
    description: 'Where north points, degrees clockwise from up',
  })
  @IsOptional()
  @ValidateIf(notNull)
  @IsInt()
  @Min(0)
  @Max(359)
  northDeg?: number | null;

  @ApiPropertyOptional({ nullable: true, maxLength: 5000 })
  @IsOptional()
  @ValidateIf(notNull)
  @IsString()
  @MaxLength(5000)
  notes?: string | null;
}

export class UpdatePlanDto extends PartialType(OmitType(CreatePlanDto, ['id'] as const)) {
  @ApiProperty({ description: 'The version you last read. A stale version returns 409.' })
  @IsInt()
  @Min(1)
  version: number;
}

export class CreateZoneDto {
  @ApiPropertyOptional({ format: 'uuid', description: 'Client-made UUID v7' })
  @IsOptional()
  @IsUUID()
  id?: string;

  @ApiProperty({ example: 'Front yard', maxLength: 100 })
  @IsString()
  @MaxLength(100)
  name: string;

  @ApiPropertyOptional({ nullable: true, example: '#F5B700' })
  @IsOptional()
  @ValidateIf(notNull)
  @IsHexColor()
  @MaxLength(7)
  color?: string | null;

  @ApiProperty({ type: [PointDto], description: 'The outline, 3 to 500 points' })
  @IsArray()
  @ArrayMinSize(3)
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => PointDto)
  points: PointDto[];

  @ApiPropertyOptional({ nullable: true, maxLength: 5000 })
  @IsOptional()
  @ValidateIf(notNull)
  @IsString()
  @MaxLength(5000)
  notes?: string | null;
}

export class UpdateZoneDto extends PartialType(OmitType(CreateZoneDto, ['id'] as const)) {
  @ApiProperty({ description: 'The version you last read. A stale version returns 409.' })
  @IsInt()
  @Min(1)
  version: number;
}

export class CreateMarkerDto {
  @ApiPropertyOptional({ format: 'uuid', description: 'Client-made UUID v7' })
  @IsOptional()
  @IsUUID()
  id?: string;

  @ApiProperty({
    enum: PLAN_MARKER_KINDS,
    description: 'transformer (a survey transformer), hub or note',
  })
  @IsIn(PLAN_MARKER_KINDS)
  kind: PlanMarkerKind;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'The survey transformer, for kind transformer. Each goes on the plan once.',
  })
  @IsOptional()
  @IsUUID()
  transformerId?: string;

  @ApiProperty({ example: 12 })
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(-COORDINATE_LIMIT)
  @Max(COORDINATE_LIMIT)
  x: number;

  @ApiProperty({ example: 40 })
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(-COORDINATE_LIMIT)
  @Max(COORDINATE_LIMIT)
  y: number;

  @ApiPropertyOptional({ nullable: true, maxLength: 100, example: 'Bore under the walk' })
  @IsOptional()
  @ValidateIf(notNull)
  @IsString()
  @MaxLength(100)
  label?: string | null;

  @ApiPropertyOptional({ nullable: true, maxLength: 5000 })
  @IsOptional()
  @ValidateIf(notNull)
  @IsString()
  @MaxLength(5000)
  notes?: string | null;
}

export class UpdateMarkerDto extends PartialType(
  OmitType(CreateMarkerDto, ['id', 'kind', 'transformerId'] as const),
) {
  @ApiProperty({ description: 'The version you last read. A stale version returns 409.' })
  @IsInt()
  @Min(1)
  version: number;
}

export class CreatePlanFixtureDto {
  @ApiPropertyOptional({ format: 'uuid', description: 'Client-made UUID v7' })
  @IsOptional()
  @IsUUID()
  id?: string;

  @ApiProperty({ format: 'uuid', description: 'The catalog fixture' })
  @IsUUID()
  fixtureId: string;

  @ApiProperty({ example: 64 })
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(-COORDINATE_LIMIT)
  @Max(COORDINATE_LIMIT)
  x: number;

  @ApiProperty({ example: 30 })
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(-COORDINATE_LIMIT)
  @Max(COORDINATE_LIMIT)
  y: number;

  @ApiPropertyOptional({ nullable: true, description: 'Degrees clockwise from up on the plan' })
  @IsOptional()
  @ValidateIf(notNull)
  @IsInt()
  @Min(0)
  @Max(359)
  aimDeg?: number | null;

  @ApiPropertyOptional({
    default: 0,
    example: 12,
    description: 'Feet of cable up a wall or tree to the fixture, added to its leg',
  })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(200)
  riseFt?: number;

  @ApiPropertyOptional({ nullable: true, maxLength: 100, example: 'Oak uplight 1' })
  @IsOptional()
  @ValidateIf(notNull)
  @IsString()
  @MaxLength(100)
  label?: string | null;

  @ApiPropertyOptional({ nullable: true, maxLength: 5000 })
  @IsOptional()
  @ValidateIf(notNull)
  @IsString()
  @MaxLength(5000)
  notes?: string | null;

  @ApiPropertyOptional({
    format: 'uuid',
    nullable: true,
    description: 'The plan wire run it hangs off. Null takes it off its run.',
  })
  @IsOptional()
  @ValidateIf(notNull)
  @IsUUID()
  runId?: string | null;

  @ApiPropertyOptional({
    type: [String],
    description:
      'Its placements on scene photos (same catalog fixture). Replaces the list when sent; a ' +
      'placement linked to another plan fixture moves to this one.',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsUUID('all', { each: true })
  placementIds?: string[];
}

export class UpdatePlanFixtureDto extends PartialType(
  OmitType(CreatePlanFixtureDto, ['id'] as const),
) {
  @ApiProperty({ description: 'The version you last read. A stale version returns 409.' })
  @IsInt()
  @Min(1)
  version: number;
}

export class CreatePlanRunDto {
  @ApiPropertyOptional({ format: 'uuid', description: 'Client-made UUID v7' })
  @IsOptional()
  @IsUUID()
  id?: string;

  @ApiProperty({ format: 'uuid', description: 'The survey wire run this draws. Once per run.' })
  @IsUUID()
  wireRunId: string;

  @ApiPropertyOptional({
    type: [PointDto],
    description:
      "The trunk's bends after the transformer, in order. Empty: every fixture is wired " +
      'straight from the transformer.',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => PointDto)
  path?: PointDto[];

  @ApiPropertyOptional({
    type: [String],
    description: 'Plan fixtures on this run. Replaces the list when sent; moves them off others.',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @IsUUID('all', { each: true })
  fixtureIds?: string[];
}

export class UpdatePlanRunDto extends PartialType(
  OmitType(CreatePlanRunDto, ['id', 'wireRunId'] as const),
) {
  @ApiProperty({ description: 'The version you last read. A stale version returns 409.' })
  @IsInt()
  @Min(1)
  version: number;
}

export class SyncPlanDto {
  @ApiPropertyOptional({ type: [String], description: 'Only these plan runs. Default: all.' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @IsUUID('all', { each: true })
  runIds?: string[];
}

// Responses

export class PlanBaseDto {
  @ApiProperty({ enum: PLAN_BASE_KINDS })
  kind: PlanBaseKind;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  mediaId: string | null;

  @ApiPropertyOptional({ nullable: true, description: 'Short-lived link to the base image' })
  imageUrl: string | null;

  @ApiProperty({ description: 'Plan units' })
  width: number;

  @ApiProperty({ description: 'Plan units' })
  height: number;

  @ApiProperty({ description: 'The drawing area in feet' })
  widthFt: number;

  @ApiProperty()
  heightFt: number;
}

export class PlanZoneDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;

  @ApiPropertyOptional({ nullable: true })
  color: string | null;

  @ApiProperty({ type: [PointDto] })
  points: PointDto[];

  @ApiProperty({ example: 1240.5 })
  areaSqFt: number;

  @ApiProperty({ type: [String], description: 'Plan fixtures inside it (the smallest zone wins)' })
  fixtureIds: string[];

  @ApiProperty({ description: 'Watts of those fixtures' })
  watts: number;

  @ApiPropertyOptional({ nullable: true })
  notes: string | null;

  @ApiProperty()
  version: number;
}

export class PlanMarkerDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: PLAN_MARKER_KINDS })
  kind: PlanMarkerKind;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  transformerId: string | null;

  @ApiProperty()
  x: number;

  @ApiProperty()
  y: number;

  @ApiPropertyOptional({ nullable: true, description: "Its own, else the transformer's label" })
  label: string | null;

  @ApiPropertyOptional({ nullable: true })
  notes: string | null;

  @ApiProperty()
  version: number;
}

export class PlanFixtureVoltageDto {
  @ApiProperty({ example: 11.4 })
  voltage: number;

  @ApiProperty({ enum: ['ok', 'low', 'high', 'unknown'] })
  status: 'ok' | 'low' | 'high' | 'unknown';

  @ApiProperty()
  minVoltage: number;

  @ApiProperty()
  maxVoltage: number;
}

export class PlanFixtureDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'uuid' })
  fixtureId: string;

  @ApiProperty({ example: 'Acme Lighting PL-100' })
  fixtureName: string;

  @ApiProperty({ example: 'path' })
  fixtureType: string;

  @ApiPropertyOptional({ nullable: true })
  wattage: number | null;

  @ApiProperty()
  x: number;

  @ApiProperty()
  y: number;

  @ApiPropertyOptional({ nullable: true })
  aimDeg: number | null;

  @ApiProperty()
  riseFt: number;

  @ApiPropertyOptional({ nullable: true })
  label: string | null;

  @ApiPropertyOptional({ nullable: true })
  notes: string | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true, description: 'The plan run it is on' })
  runId: string | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true, description: 'The zone it is in' })
  zoneId: string | null;

  @ApiProperty({ type: [String], description: 'Its placements on scene photos' })
  placementIds: string[];

  @ApiPropertyOptional({
    type: PlanFixtureVoltageDto,
    nullable: true,
    description: "From the voltage-drop check, once its run's lengths are sent to the survey",
  })
  electrical: PlanFixtureVoltageDto | null;

  @ApiProperty()
  version: number;
}

export class PlanRunStopDto {
  @ApiProperty({ format: 'uuid' })
  planFixtureId: string;

  @ApiProperty({
    description: 'Feet of trunk from the previous stop (the first from the transformer)',
  })
  distanceFt: number;

  @ApiProperty({ description: 'Feet from the trunk to the fixture, rise included' })
  legFt: number;

  @ApiProperty({ type: PointDto, description: 'Where the leg leaves the trunk' })
  joint: PointDto;
}

export class PlanRunDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'uuid' })
  wireRunId: string;

  @ApiProperty({ example: 'Front walk' })
  label: string;

  @ApiProperty({ format: 'uuid' })
  transformerId: string;

  @ApiPropertyOptional({
    format: 'uuid',
    nullable: true,
    description: "The transformer's marker, where the run starts. Null: not placed yet.",
  })
  transformerMarkerId: string | null;

  @ApiProperty()
  gaugeAwg: number;

  @ApiPropertyOptional({ nullable: true })
  tapV: number | null;

  @ApiProperty({ type: [PointDto] })
  path: PointDto[];

  @ApiProperty({
    type: [PlanRunStopDto],
    description: 'Its fixtures in order from the transformer',
  })
  stops: PlanRunStopDto[];

  @ApiPropertyOptional({ nullable: true, description: 'Drawn trunk in feet. Null: not placed.' })
  trunkFt: number | null;

  @ApiPropertyOptional({ nullable: true, description: 'Cable the drawing needs, legs included' })
  cableFt: number | null;

  @ApiProperty({ description: "Cable on the survey's run now" })
  surveyCableFt: number;

  @ApiProperty({ description: "The survey's run has the plan's fixtures and lengths" })
  inSync: boolean;

  @ApiProperty()
  version: number;
}

export class PlanIssueDto {
  @ApiProperty({ enum: ['error', 'warning'] })
  severity: 'error' | 'warning';

  @ApiProperty({ example: 'run_out_of_sync' })
  code: string;

  @ApiProperty()
  message: string;

  @ApiPropertyOptional({ format: 'uuid' })
  runId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  planFixtureId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  transformerId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  wireRunId?: string;
}

export class PlanTotalsDto {
  @ApiProperty()
  fixtures: number;

  @ApiProperty()
  watts: number;

  @ApiProperty({ description: 'Cable of every placed run, as drawn' })
  cableFt: number;
}

export class LightingPlanDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'uuid' })
  projectId: string;

  @ApiProperty({ type: PlanBaseDto })
  base: PlanBaseDto;

  @ApiProperty({ example: 0.12 })
  feetPerUnit: number;

  @ApiPropertyOptional({ nullable: true })
  northDeg: number | null;

  @ApiPropertyOptional({ nullable: true })
  notes: string | null;

  @ApiProperty({ type: [PlanZoneDto] })
  zones: PlanZoneDto[];

  @ApiProperty({ type: [PlanMarkerDto] })
  markers: PlanMarkerDto[];

  @ApiProperty({ type: [PlanFixtureDto] })
  fixtures: PlanFixtureDto[];

  @ApiProperty({ type: [PlanRunDto] })
  runs: PlanRunDto[];

  @ApiProperty({ type: [PlanIssueDto] })
  issues: PlanIssueDto[];

  @ApiProperty({ type: PlanTotalsDto })
  totals: PlanTotalsDto;

  @ApiProperty()
  version: number;

  @ApiProperty()
  createdAt: Date;

  @ApiProperty()
  updatedAt: Date;
}

export class SkippedRunDto {
  @ApiProperty({ format: 'uuid' })
  runId: string;

  @ApiProperty({ example: 'transformer_not_placed' })
  reason: string;
}

export class PlanSyncResultDto {
  @ApiProperty({ type: [String], description: 'Plan runs whose lengths went to the survey' })
  synced: string[];

  @ApiProperty({ type: [SkippedRunDto] })
  skipped: SkippedRunDto[];

  @ApiProperty({ type: LightingPlanDto })
  plan: LightingPlanDto;
}
