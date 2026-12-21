import { ApiProperty, ApiPropertyOptional, OmitType } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

import {
  ASSET_KINDS,
  ASSET_STATUSES,
  VISIT_ACTIONS,
  WARRANTY_CLAIM_STATUSES,
  WARRANTY_COVERS,
  WARRANTY_RESOLUTIONS,
  type AssetKind,
  type AssetStatus,
  type VisitAction,
  type WarrantyClaimStatus,
  type WarrantyCover,
  type WarrantyResolution,
} from '../../database/schema/index.js';
import type { WarrantyState } from './care-dates.js';

export const DATE = /^\d{4}-\d{2}-\d{2}$/;

const WARRANTY_STATES: WarrantyState[] = ['none', 'active', 'ending_soon', 'expired'];

export class AssetSettingsDto {
  @ApiPropertyOptional({ nullable: true, minimum: 0, maximum: 359 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(359)
  aimDeg?: number | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 1 })
  @Min(1)
  @Max(180)
  beamDeg?: number | null;

  @ApiPropertyOptional({ nullable: true, minimum: 1, maximum: 100 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100)
  brightnessPct?: number | null;

  @ApiPropertyOptional({ nullable: true, maxLength: 120 })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  lamp?: string | null;

  @ApiPropertyOptional({ nullable: true, minimum: 1000, maximum: 10000 })
  @IsOptional()
  @IsInt()
  @Min(1000)
  @Max(10000)
  colorTempK?: number | null;
}

export class CreateAssetDto {
  @ApiPropertyOptional({ format: 'uuid', description: 'Client-made id; sending it again is safe' })
  @IsOptional()
  @IsUUID()
  id?: string;

  @ApiProperty({ enum: ASSET_KINDS })
  @IsIn(ASSET_KINDS)
  kind: AssetKind;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'A catalog fixture (sets name and warranty)',
  })
  @IsOptional()
  @IsUUID()
  fixtureId?: string;

  @ApiPropertyOptional({ format: 'uuid', description: 'A catalog accessory, e.g. a transformer' })
  @IsOptional()
  @IsUUID()
  accessoryId?: string;

  @ApiPropertyOptional({ maxLength: 200, description: 'Needed without a catalog item' })
  @IsOptional()
  @IsString()
  @Length(1, 200)
  name?: string;

  @ApiPropertyOptional({ example: 'Oak, north side', maxLength: 200 })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  label?: string;

  @ApiPropertyOptional({ maxLength: 120 })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  serialNumber?: string;

  @ApiPropertyOptional({ format: 'uuid', description: 'The job that installed it' })
  @IsOptional()
  @IsUUID()
  projectId?: string;

  @ApiPropertyOptional({ example: '2027-03-04', description: 'Defaults to today' })
  @IsOptional()
  @Matches(DATE, { message: 'installedOn must be YYYY-MM-DD' })
  installedOn?: string;

  @ApiPropertyOptional({
    nullable: true,
    minimum: 0,
    maximum: 1200,
    description: "Manufacturer's warranty; defaults to the catalog's",
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1200)
  productWarrantyMonths?: number | null;

  @ApiPropertyOptional({
    default: true,
    description: "Give it the company's workmanship warranty from the install date",
  })
  @IsOptional()
  @IsBoolean()
  laborWarranty?: boolean;

  @ApiPropertyOptional({ type: AssetSettingsDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => AssetSettingsDto)
  settings?: AssetSettingsDto;

  @ApiPropertyOptional({ maxLength: 5000 })
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  notes?: string;

  @ApiPropertyOptional({ format: 'uuid', description: 'The service visit where it was added' })
  @IsOptional()
  @IsUUID()
  visitId?: string;
}

export class UpdateAssetDto {
  @ApiProperty()
  @IsInt()
  version: number;

  @ApiPropertyOptional({ maxLength: 200 })
  @IsOptional()
  @IsString()
  @Length(1, 200)
  name?: string;

  @ApiPropertyOptional({ nullable: true, maxLength: 200 })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  label?: string | null;

  @ApiPropertyOptional({ nullable: true, maxLength: 120 })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  serialNumber?: string | null;

  @ApiPropertyOptional({ nullable: true, example: '2039-03-03', description: 'Override' })
  @IsOptional()
  @Matches(DATE, { message: 'productWarrantyEndsOn must be YYYY-MM-DD' })
  productWarrantyEndsOn?: string | null;

  @ApiPropertyOptional({ nullable: true, example: '2029-03-03', description: 'Override' })
  @IsOptional()
  @Matches(DATE, { message: 'laborWarrantyEndsOn must be YYYY-MM-DD' })
  laborWarrantyEndsOn?: string | null;

  @ApiPropertyOptional({ type: AssetSettingsDto, description: 'Fields left out keep their value' })
  @IsOptional()
  @ValidateNested()
  @Type(() => AssetSettingsDto)
  settings?: AssetSettingsDto;

  @ApiPropertyOptional({ nullable: true, maxLength: 5000 })
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  notes?: string | null;
}

export class ReplaceAssetDto {
  @ApiPropertyOptional({ format: 'uuid', description: 'Client-made id of the new asset' })
  @IsOptional()
  @IsUUID()
  id?: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'A different catalog fixture; else the same',
  })
  @IsOptional()
  @IsUUID()
  fixtureId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  accessoryId?: string;

  @ApiPropertyOptional({ maxLength: 200 })
  @IsOptional()
  @IsString()
  @Length(1, 200)
  name?: string;

  @ApiPropertyOptional({ maxLength: 120 })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  serialNumber?: string;

  @ApiProperty({ example: 'Lens cracked, water inside', maxLength: 1000 })
  @IsString()
  @Length(1, 1000)
  reason: string;

  @ApiPropertyOptional({ example: '2027-09-14', description: 'Defaults to today' })
  @IsOptional()
  @Matches(DATE, { message: 'replacedOn must be YYYY-MM-DD' })
  replacedOn?: string;

  @ApiPropertyOptional({
    default: true,
    description: 'The new one gets a fresh workmanship warranty from today',
  })
  @IsOptional()
  @IsBoolean()
  laborWarranty?: boolean;

  @ApiPropertyOptional({ format: 'uuid', description: 'The service visit it was done on' })
  @IsOptional()
  @IsUUID()
  visitId?: string;
}

/** A replacement made to resolve a warranty claim: the claim's issue is the reason. */
export class ClaimReplacementDto extends OmitType(ReplaceAssetDto, [
  'reason',
  'visitId',
] as const) {}

export class RemoveAssetDto {
  @ApiProperty({ example: 'Client asked for it to come out', maxLength: 1000 })
  @IsString()
  @Length(1, 1000)
  reason: string;

  @ApiPropertyOptional({ example: '2027-09-14', description: 'Defaults to today' })
  @IsOptional()
  @Matches(DATE, { message: 'removedOn must be YYYY-MM-DD' })
  removedOn?: string;

  @ApiPropertyOptional({ format: 'uuid', description: 'The service visit it was done on' })
  @IsOptional()
  @IsUUID()
  visitId?: string;
}

export class AssetQueryDto {
  @ApiPropertyOptional({ enum: ASSET_STATUSES, description: 'Defaults to active' })
  @IsOptional()
  @IsIn([...ASSET_STATUSES, 'all'])
  status?: AssetStatus | 'all';
}

export class ExpiringWarrantiesQueryDto {
  @ApiPropertyOptional({ default: 60, minimum: 1, maximum: 365 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(365)
  withinDays?: number;
}

export class WarrantyDto {
  @ApiProperty({ enum: WARRANTY_STATES })
  state: WarrantyState;

  @ApiPropertyOptional({ nullable: true, example: '2029-03-03' })
  endsOn: string | null;

  @ApiPropertyOptional({ nullable: true, description: 'Negative once it has ended' })
  daysLeft: number | null;
}

export class AssetDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'uuid' })
  propertyId: string;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  projectId: string | null;

  @ApiProperty({ enum: ASSET_KINDS })
  kind: AssetKind;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  fixtureId: string | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  accessoryId: string | null;

  @ApiProperty()
  name: string;

  @ApiPropertyOptional({ nullable: true })
  label: string | null;

  @ApiPropertyOptional({ nullable: true })
  serialNumber: string | null;

  @ApiProperty({ enum: ASSET_STATUSES })
  status: AssetStatus;

  @ApiProperty({ example: '2027-03-04' })
  installedOn: string;

  @ApiProperty({ type: WarrantyDto, description: "The manufacturer's warranty" })
  productWarranty: WarrantyDto;

  @ApiProperty({ type: WarrantyDto, description: "The company's workmanship warranty" })
  laborWarranty: WarrantyDto;

  @ApiProperty({ type: AssetSettingsDto })
  settings: AssetSettingsDto;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  replacedById: string | null;

  @ApiPropertyOptional({ nullable: true })
  endedOn: string | null;

  @ApiPropertyOptional({ nullable: true })
  endReason: string | null;

  @ApiPropertyOptional({ nullable: true })
  notes: string | null;

  @ApiProperty()
  createdAt: Date;

  @ApiProperty()
  version: number;
}

export class AssetHistoryItemDto {
  @ApiProperty({ format: 'uuid' })
  visitId: string;

  @ApiProperty()
  visitTitle: string;

  @ApiProperty({ enum: VISIT_ACTIONS })
  action: VisitAction;

  @ApiPropertyOptional({ nullable: true })
  notes: string | null;

  @ApiProperty()
  at: Date;
}

export class AssetDetailDto extends AssetDto {
  @ApiProperty({ type: () => [WarrantyClaimDto] })
  claims: WarrantyClaimDto[];

  @ApiProperty({ type: [AssetHistoryItemDto], description: 'What service visits did to it' })
  history: AssetHistoryItemDto[];
}

export class AssetRegisterBuildDto {
  @ApiProperty({ description: 'Assets added by this call' })
  added: number;

  @ApiProperty({ description: 'Already in the register (building again changes nothing)' })
  existing: number;

  @ApiProperty({ type: [AssetDto] })
  assets: AssetDto[];
}

export class ExpiringWarrantyDto extends AssetDto {
  @ApiPropertyOptional({ nullable: true, description: 'The client, for calling them' })
  clientName: string | null;

  @ApiProperty({ description: 'Whether the property has an active service plan' })
  onServicePlan: boolean;
}

// ---- Warranty claims ----

export class CreateWarrantyClaimDto {
  @ApiPropertyOptional({ format: 'uuid', description: 'Client-made id; sending it again is safe' })
  @IsOptional()
  @IsUUID()
  id?: string;

  @ApiProperty({ enum: WARRANTY_COVERS, description: "product: the maker's; labor: yours" })
  @IsIn(WARRANTY_COVERS)
  cover: WarrantyCover;

  @ApiProperty({ example: 'No light; driver failed', maxLength: 2000 })
  @IsString()
  @Length(1, 2000)
  issue: string;

  @ApiPropertyOptional({ format: 'uuid', description: 'The service visit where it was found' })
  @IsOptional()
  @IsUUID()
  visitId?: string;
}

export class SubmitWarrantyClaimDto {
  @ApiPropertyOptional({ example: 'RMA-88213', maxLength: 120 })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  manufacturerRef?: string;
}

export class DecideWarrantyClaimDto {
  @ApiProperty()
  @IsBoolean()
  approved: boolean;

  @ApiPropertyOptional({ maxLength: 2000 })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string;
}

export class ResolveWarrantyClaimDto {
  @ApiProperty({ enum: WARRANTY_RESOLUTIONS })
  @IsIn(WARRANTY_RESOLUTIONS)
  resolution: WarrantyResolution;

  @ApiPropertyOptional({ maxLength: 2000 })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string;

  @ApiPropertyOptional({
    type: ClaimReplacementDto,
    description: 'For resolution replaced: the new asset; the old one is marked replaced',
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => ClaimReplacementDto)
  replacement?: ClaimReplacementDto;
}

export class WarrantyClaimQueryDto {
  @ApiPropertyOptional({ enum: WARRANTY_CLAIM_STATUSES })
  @IsOptional()
  @IsIn(WARRANTY_CLAIM_STATUSES)
  status?: WarrantyClaimStatus;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  propertyId?: string;
}

export class WarrantyClaimDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'uuid' })
  assetId: string;

  @ApiProperty()
  assetName: string;

  @ApiProperty({ format: 'uuid' })
  propertyId: string;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  visitId: string | null;

  @ApiProperty({ enum: WARRANTY_COVERS })
  cover: WarrantyCover;

  @ApiProperty()
  issue: string;

  @ApiProperty({ enum: WARRANTY_CLAIM_STATUSES })
  status: WarrantyClaimStatus;

  @ApiProperty({ description: 'The warranty was running when the claim was made' })
  inWarranty: boolean;

  @ApiPropertyOptional({ nullable: true })
  manufacturerRef: string | null;

  @ApiPropertyOptional({ nullable: true })
  decisionNotes: string | null;

  @ApiPropertyOptional({ enum: WARRANTY_RESOLUTIONS, nullable: true })
  resolution: WarrantyResolution | null;

  @ApiPropertyOptional({ nullable: true })
  resolutionNotes: string | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  replacementAssetId: string | null;

  @ApiPropertyOptional({ nullable: true })
  submittedAt: Date | null;

  @ApiPropertyOptional({ nullable: true })
  decidedAt: Date | null;

  @ApiPropertyOptional({ nullable: true })
  resolvedAt: Date | null;

  @ApiProperty()
  createdAt: Date;

  @ApiProperty()
  version: number;
}
