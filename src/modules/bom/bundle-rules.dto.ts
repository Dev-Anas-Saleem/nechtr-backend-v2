import { ApiProperty, ApiPropertyOptional, OmitType, PartialType } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Max,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';

import {
  ACCESSORY_KINDS,
  BUNDLE_RULE_MODES,
  FIXTURE_TYPES,
  type BundleRuleMode,
  type FixtureType,
} from '../../database/schema/index.js';
import { FixtureRefDto } from './bom.dto.js';

export class AccessoryRefDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  brandName: string;

  @ApiProperty()
  model: string;

  @ApiProperty()
  name: string;

  @ApiProperty({ enum: ACCESSORY_KINDS })
  kind: string;

  @ApiProperty({ enum: ['each', 'ft'] })
  unit: string;

  @ApiProperty({ description: 'False when the accessory has since been retired from the catalog' })
  active: boolean;
}

export class CreateBundleRuleDto {
  @ApiPropertyOptional({ format: 'uuid', description: 'Client-made UUID v7 for offline edits' })
  @IsOptional()
  @IsUUID()
  id?: string;

  @ApiProperty({ example: 'Connector per fixture', maxLength: 120 })
  @IsString()
  @Length(1, 120)
  name: string;

  @ApiPropertyOptional({
    format: 'uuid',
    nullable: true,
    description: 'Apply to this fixture only. Leave out with fixtureType for every fixture.',
  })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsUUID()
  fixtureId?: string | null;

  @ApiPropertyOptional({
    enum: FIXTURE_TYPES,
    nullable: true,
    description: 'Apply to every fixture of this type',
  })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsIn(FIXTURE_TYPES)
  fixtureType?: FixtureType | null;

  @ApiProperty({ format: 'uuid', description: 'The accessory the rule adds' })
  @IsUUID()
  accessoryId: string;

  @ApiProperty({
    enum: BUNDLE_RULE_MODES,
    description:
      'per_fixture: quantity per fixture. per_group: quantity per groupSize fixtures. ' +
      "per_watts: enough units to carry the fixtures' watts at loadFactor of capacity.",
  })
  @IsIn(BUNDLE_RULE_MODES)
  mode: BundleRuleMode;

  @ApiPropertyOptional({ default: 1, example: 25, description: 'Units added (feet for wire)' })
  @IsOptional()
  @IsNumber()
  @Min(0.01)
  @Max(10000)
  quantity?: number;

  @ApiPropertyOptional({ example: 6, nullable: true, description: 'per_group only' })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsInt()
  @Min(1)
  @Max(1000)
  groupSize?: number | null;

  @ApiPropertyOptional({
    example: 0.8,
    nullable: true,
    description: 'per_watts only. Defaults to 0.8 (load transformers to 80%).',
  })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsNumber()
  @Min(0.1)
  @Max(1)
  loadFactor?: number | null;

  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'A Nechtr default rule this one takes the place of. Send active: false to switch the ' +
      'default off.',
  })
  @IsOptional()
  @IsUUID()
  replacesRuleId?: string;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  active?: boolean;
}

export class UpdateBundleRuleDto extends PartialType(
  OmitType(CreateBundleRuleDto, ['id', 'replacesRuleId'] as const),
) {
  @ApiProperty({ description: 'The version you last read. A stale version returns 409.' })
  @IsInt()
  @Min(1)
  version: number;
}

export class BundleRuleDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({
    enum: ['nechtr', 'company'],
    description: "nechtr: a default every company gets; company: this company's own",
  })
  scope: string;

  @ApiProperty()
  name: string;

  @ApiPropertyOptional({ type: FixtureRefDto, nullable: true })
  fixture: FixtureRefDto | null;

  @ApiPropertyOptional({ enum: FIXTURE_TYPES, nullable: true })
  fixtureType: string | null;

  @ApiProperty({ type: AccessoryRefDto })
  accessory: AccessoryRefDto;

  @ApiProperty({ enum: BUNDLE_RULE_MODES })
  mode: string;

  @ApiProperty()
  quantity: number;

  @ApiPropertyOptional({ nullable: true })
  groupSize: number | null;

  @ApiPropertyOptional({ nullable: true })
  loadFactor: number | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  replacesRuleId: string | null;

  @ApiProperty()
  active: boolean;

  @ApiProperty({
    description: 'Whether BOMs use it: active, and (for a default) not replaced by the company',
  })
  inEffect: boolean;

  @ApiProperty()
  version: number;
}

export class PreviewFixtureDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  fixtureId: string;

  @ApiProperty({ minimum: 1, example: 12 })
  @IsInt()
  @Min(1)
  @Max(10000)
  quantity: number;
}

export class BundlePreviewRequestDto {
  @ApiProperty({ type: [PreviewFixtureDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => PreviewFixtureDto)
  fixtures: PreviewFixtureDto[];
}

export class AccessoryLineDto {
  @ApiProperty({ type: AccessoryRefDto })
  accessory: AccessoryRefDto;

  @ApiProperty({ format: 'uuid' })
  ruleId: string;

  @ApiProperty()
  ruleName: string;

  @ApiProperty({ description: 'In the accessory unit, rounded up to whole packs' })
  quantity: number;

  @ApiProperty({ example: '1 per fixture × 22 fixtures' })
  explanation: string;
}
