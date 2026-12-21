import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsBoolean,
  IsEmail,
  IsIn,
  IsInt,
  IsISO4217CurrencyCode,
  IsNumber,
  IsOptional,
  IsString,
  IsTimeZone,
  IsUrl,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';

import { PresignedRequestDto } from '../media/media.dto.js';

const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

export class BusinessHoursDto {
  @ApiProperty({ enum: DAYS })
  @IsIn(DAYS)
  day: (typeof DAYS)[number];

  @ApiProperty({ example: '08:00' })
  @Matches(HHMM, { message: 'open must be HH:MM' })
  open: string;

  @ApiProperty({ example: '17:30' })
  @Matches(HHMM, { message: 'close must be HH:MM' })
  close: string;
}

export class UpdateCompanySettingsDto {
  @ApiProperty({
    description:
      'The version you last read (0 before the first save). A stale version returns 409.',
  })
  @IsInt()
  @Min(0)
  version: number;

  @ApiPropertyOptional({ example: 'USD' })
  @IsOptional()
  @IsISO4217CurrencyCode()
  currency?: string;

  @ApiPropertyOptional({ example: 'America/Chicago' })
  @IsOptional()
  @IsTimeZone()
  timezone?: string;

  @ApiPropertyOptional({ example: 8500, description: 'Labor per hour, in cents' })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10_000_000)
  laborRateCents?: number;

  @ApiPropertyOptional({ example: 35, description: 'Added to material cost, in percent' })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(1000)
  markupPercent?: number;

  @ApiPropertyOptional({ example: 8.25 })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  @Max(100)
  taxRatePercent?: number;

  @ApiPropertyOptional({ description: 'Whether installation labor is taxed too' })
  @IsOptional()
  @IsBoolean()
  taxLabor?: boolean;

  @ApiPropertyOptional({ example: 50, description: 'Deposit due on signing, percent of total' })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100)
  depositPercent?: number;

  @ApiPropertyOptional({ example: 30, description: 'How long a proposal stays open' })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(365)
  proposalValidDays?: number;

  @ApiPropertyOptional({
    example: 10,
    description: 'Voltage-drop check: least a fixture must get when the catalog gives no range',
  })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(1)
  @Max(30)
  minFixtureVoltage?: number;

  @ApiPropertyOptional({ example: 15, description: 'Most a fixture may get, same rule' })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(1)
  @Max(30)
  maxFixtureVoltage?: number;

  @ApiPropertyOptional({
    example: 80,
    description: "Warn above this share of a transformer's rating",
  })
  @IsOptional()
  @IsInt()
  @Min(10)
  @Max(100)
  transformerMaxLoadPercent?: number;

  @ApiPropertyOptional({
    description: "Only send supplier orders once the signed proposal's deposit is paid",
  })
  @IsOptional()
  @IsBoolean()
  ordersRequireDeposit?: boolean;

  @ApiPropertyOptional({
    example: 24,
    minimum: 0,
    maximum: 600,
    description: 'Months of your own workmanship warranty on installed lighting',
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(600)
  laborWarrantyMonths?: number;

  @ApiPropertyOptional({
    example: 21,
    minimum: 1,
    maximum: 120,
    description: 'Days ahead to hear about due service visits, renewals and ending warranties',
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(120)
  careReminderDays?: number;

  @ApiPropertyOptional({ nullable: true, maxLength: 20000 })
  @IsOptional()
  @IsString()
  @MaxLength(20000)
  proposalTerms?: string | null;

  @ApiPropertyOptional({ nullable: true, maxLength: 20000 })
  @IsOptional()
  @IsString()
  @MaxLength(20000)
  warrantyTerms?: string | null;

  @ApiPropertyOptional({
    nullable: true,
    maxLength: 20000,
    description: 'Care guide for the handover pack. Empty uses a built-in one.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(20000)
  careGuide?: string | null;

  @ApiPropertyOptional({ type: [BusinessHoursDto], description: 'A missing day is closed' })
  @IsOptional()
  @ArrayMaxSize(14)
  @ValidateNested({ each: true })
  @Type(() => BusinessHoursDto)
  businessHours?: BusinessHoursDto[];

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsEmail()
  @MaxLength(320)
  contactEmail?: string | null;

  @ApiPropertyOptional({ nullable: true, maxLength: 50 })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  contactPhone?: string | null;

  @ApiPropertyOptional({ nullable: true, example: 'https://glowlighting.example' })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsUrl({ protocols: ['https', 'http'], require_protocol: true })
  @MaxLength(500)
  website?: string | null;

  @ApiPropertyOptional({ nullable: true, maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  address?: string | null;
}

export class CompanySettingsDto {
  @ApiProperty()
  currency: string;

  @ApiProperty()
  timezone: string;

  @ApiProperty({ description: 'Labor per hour, in cents' })
  laborRateCents: number;

  @ApiProperty()
  markupPercent: number;

  @ApiProperty()
  taxRatePercent: number;

  @ApiProperty()
  taxLabor: boolean;

  @ApiProperty()
  depositPercent: number;

  @ApiProperty()
  proposalValidDays: number;

  @ApiProperty()
  minFixtureVoltage: number;

  @ApiProperty()
  maxFixtureVoltage: number;

  @ApiProperty()
  transformerMaxLoadPercent: number;

  @ApiProperty()
  ordersRequireDeposit: boolean;

  @ApiPropertyOptional({ nullable: true })
  proposalTerms: string | null;

  @ApiPropertyOptional({ nullable: true })
  warrantyTerms: string | null;

  @ApiPropertyOptional({ nullable: true })
  careGuide: string | null;

  @ApiProperty()
  laborWarrantyMonths: number;

  @ApiProperty()
  careReminderDays: number;

  @ApiProperty({ type: [BusinessHoursDto] })
  businessHours: BusinessHoursDto[];

  @ApiPropertyOptional({ nullable: true })
  contactEmail: string | null;

  @ApiPropertyOptional({ nullable: true })
  contactPhone: string | null;

  @ApiPropertyOptional({ nullable: true })
  website: string | null;

  @ApiPropertyOptional({ nullable: true })
  address: string | null;

  @ApiPropertyOptional({ nullable: true, description: 'Short-lived download URL of the logo' })
  logoUrl: string | null;

  @ApiProperty({ description: '0 until the settings are first saved' })
  version: number;
}

export const LOGO_CONTENT_TYPES = { 'image/png': 'png', 'image/jpeg': 'jpg' } as const;
export type LogoContentType = keyof typeof LOGO_CONTENT_TYPES;

export class CreateLogoUploadDto {
  @ApiProperty({ enum: Object.keys(LOGO_CONTENT_TYPES) })
  @IsIn(Object.keys(LOGO_CONTENT_TYPES))
  contentType: LogoContentType;

  @ApiProperty({ example: 48_000, maximum: 5 * 1024 * 1024 })
  @IsInt()
  @Min(1)
  @Max(5 * 1024 * 1024)
  byteSize: number;
}

export class CompleteLogoUploadDto {
  @ApiProperty({ format: 'uuid', description: 'From the upload response' })
  @IsUUID()
  uploadId: string;

  @ApiProperty({ enum: Object.keys(LOGO_CONTENT_TYPES) })
  @IsIn(Object.keys(LOGO_CONTENT_TYPES))
  contentType: LogoContentType;
}

export class LogoUploadDto {
  @ApiProperty({ format: 'uuid' })
  uploadId: string;

  @ApiProperty({ type: PresignedRequestDto, description: 'PUT the file here, with these headers' })
  upload: PresignedRequestDto;
}
