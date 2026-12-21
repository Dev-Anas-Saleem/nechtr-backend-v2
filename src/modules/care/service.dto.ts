import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDate,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

import {
  SERVICE_AGREEMENT_STATUSES,
  SERVICE_VISIT_KINDS,
  SERVICE_VISIT_STATUSES,
  VISIT_ACTIONS,
  type ServiceAgreementStatus,
  type ServiceVisitKind,
  type ServiceVisitStatus,
  type VisitAction,
} from '../../database/schema/index.js';
import { ClientSummaryDto } from '../customers/customers.dto.js';
import { AppointmentDto } from '../scheduling/appointments.dto.js';
import { DATE } from './assets.dto.js';

// ---- Service plans ----

export class CreateServicePlanDto {
  @ApiProperty({ example: 'Care Plus', maxLength: 120 })
  @IsString()
  @Length(1, 120)
  name: string;

  @ApiPropertyOptional({ maxLength: 2000 })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;

  @ApiProperty({ example: 2, minimum: 1, maximum: 12 })
  @IsInt()
  @Min(1)
  @Max(12)
  visitsPerYear: number;

  @ApiProperty({ example: 29900, description: 'For one term, in cents' })
  @IsInt()
  @Min(0)
  @Max(100_000_000)
  priceCents: number;

  @ApiPropertyOptional({ default: 12, minimum: 1, maximum: 60 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(60)
  termMonths?: number;

  @ApiPropertyOptional({
    type: [String],
    example: ['Clean lenses', 'Trim plants back', 'Re-aim fixtures', 'Check timer and photocell'],
    description: "Each visit's checklist. Empty uses the built-in one.",
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  @Length(1, 200, { each: true })
  checklist?: string[];
}

export class UpdateServicePlanDto {
  @ApiProperty()
  @IsInt()
  version: number;

  @ApiPropertyOptional({ maxLength: 120 })
  @IsOptional()
  @IsString()
  @Length(1, 120)
  name?: string;

  @ApiPropertyOptional({ nullable: true, maxLength: 2000 })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string | null;

  @ApiPropertyOptional({ minimum: 1, maximum: 12 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(12)
  visitsPerYear?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100_000_000)
  priceCents?: number;

  @ApiPropertyOptional({ minimum: 1, maximum: 60 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(60)
  termMonths?: number;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  @Length(1, 200, { each: true })
  checklist?: string[];

  @ApiPropertyOptional({ description: 'Off: no new sign-ups; existing agreements carry on' })
  @IsOptional()
  @IsBoolean()
  active?: boolean;
}

export class ServicePlanDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;

  @ApiPropertyOptional({ nullable: true })
  description: string | null;

  @ApiProperty()
  visitsPerYear: number;

  @ApiProperty()
  priceCents: number;

  @ApiProperty()
  currency: string;

  @ApiProperty()
  termMonths: number;

  @ApiProperty({ type: [String] })
  checklist: string[];

  @ApiProperty()
  active: boolean;

  @ApiProperty({ description: 'Active agreements on this plan' })
  activeAgreements: number;

  @ApiProperty()
  version: number;
}

// ---- Service agreements ----

export class CreateServiceAgreementDto {
  @ApiPropertyOptional({ format: 'uuid', description: 'Client-made id; sending it again is safe' })
  @IsOptional()
  @IsUUID()
  id?: string;

  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  planId: string;

  @ApiPropertyOptional({ example: '2027-03-15', description: 'Defaults to today' })
  @IsOptional()
  @Matches(DATE, { message: 'startsOn must be YYYY-MM-DD' })
  startsOn?: string;

  @ApiPropertyOptional({ description: "Defaults to the plan's price" })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100_000_000)
  priceCents?: number;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  autoRenew?: boolean;

  @ApiPropertyOptional({ default: true, description: 'Draft the invoice for the first term' })
  @IsOptional()
  @IsBoolean()
  draftInvoice?: boolean;

  @ApiPropertyOptional({ maxLength: 5000 })
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  notes?: string;
}

export class UpdateServiceAgreementDto {
  @ApiProperty()
  @IsInt()
  version: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  autoRenew?: boolean;

  @ApiPropertyOptional({ example: '2027-10-01', description: 'Move the next maintenance visit' })
  @IsOptional()
  @Matches(DATE, { message: 'nextVisitDueOn must be YYYY-MM-DD' })
  nextVisitDueOn?: string;

  @ApiPropertyOptional({ description: 'Price of the next term' })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100_000_000)
  priceCents?: number;

  @ApiPropertyOptional({ nullable: true, maxLength: 5000 })
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  notes?: string | null;
}

export class CancelServiceAgreementDto {
  @ApiPropertyOptional({ example: 'Client moved', maxLength: 1000 })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  reason?: string;
}

export class ServiceAgreementQueryDto {
  @ApiPropertyOptional({ enum: SERVICE_AGREEMENT_STATUSES, description: 'Defaults to active' })
  @IsOptional()
  @IsIn(SERVICE_AGREEMENT_STATUSES)
  status?: ServiceAgreementStatus;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  propertyId?: string;
}

export class ServiceAgreementDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'uuid' })
  propertyId: string;

  @ApiProperty({ format: 'uuid' })
  projectId: string;

  @ApiPropertyOptional({ type: ClientSummaryDto, nullable: true })
  client: ClientSummaryDto | null;

  @ApiProperty({ format: 'uuid' })
  planId: string;

  @ApiProperty()
  planName: string;

  @ApiProperty()
  visitsPerYear: number;

  @ApiProperty()
  priceCents: number;

  @ApiProperty()
  currency: string;

  @ApiProperty()
  termMonths: number;

  @ApiProperty({ type: [String] })
  checklist: string[];

  @ApiProperty({ enum: SERVICE_AGREEMENT_STATUSES })
  status: ServiceAgreementStatus;

  @ApiProperty()
  startsOn: string;

  @ApiProperty({ description: 'Counts from 1' })
  term: number;

  @ApiProperty()
  termStartsOn: string;

  @ApiProperty()
  termEndsOn: string;

  @ApiProperty()
  autoRenew: boolean;

  @ApiPropertyOptional({ nullable: true })
  nextVisitDueOn: string | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true, description: "This term's invoice" })
  invoiceId: string | null;

  @ApiPropertyOptional({ nullable: true })
  notes: string | null;

  @ApiPropertyOptional({ nullable: true })
  endedAt: Date | null;

  @ApiPropertyOptional({ nullable: true })
  endReason: string | null;

  @ApiProperty()
  createdAt: Date;

  @ApiProperty()
  version: number;
}

export class OpenMaintenanceVisitDto {
  @ApiPropertyOptional({ format: 'uuid', description: 'Client-made id; sending it again is safe' })
  @IsOptional()
  @IsUUID()
  id?: string;

  @ApiPropertyOptional({ maxLength: 5000 })
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  notes?: string;
}

// ---- Service visits ----

export class CreateServiceVisitDto {
  @ApiPropertyOptional({ format: 'uuid', description: 'Client-made id; sending it again is safe' })
  @IsOptional()
  @IsUUID()
  id?: string;

  @ApiProperty({ enum: SERVICE_VISIT_KINDS })
  @IsIn(SERVICE_VISIT_KINDS)
  kind: ServiceVisitKind;

  @ApiPropertyOptional({ example: 'Two path lights out', maxLength: 200 })
  @IsOptional()
  @IsString()
  @Length(1, 200)
  title?: string;

  @ApiPropertyOptional({ example: '2027-09-15' })
  @IsOptional()
  @Matches(DATE, { message: 'dueOn must be YYYY-MM-DD' })
  dueOn?: string;

  @ApiPropertyOptional({ maxLength: 5000 })
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  notes?: string;
}

export class UpdateServiceVisitDto {
  @ApiProperty()
  @IsInt()
  version: number;

  @ApiPropertyOptional({ maxLength: 200 })
  @IsOptional()
  @IsString()
  @Length(1, 200)
  title?: string;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @Matches(DATE, { message: 'dueOn must be YYYY-MM-DD' })
  dueOn?: string | null;

  @ApiPropertyOptional({ nullable: true, maxLength: 5000 })
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  notes?: string | null;

  @ApiPropertyOptional({ nullable: true, maxLength: 5000, description: 'For the client report' })
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  summary?: string | null;
}

export class ScheduleServiceVisitDto {
  @ApiPropertyOptional({ format: 'uuid', description: 'Client-made appointment id' })
  @IsOptional()
  @IsUUID()
  id?: string;

  @ApiProperty({ example: '2027-09-14T15:00:00Z' })
  @Type(() => Date)
  @IsDate()
  startsAt: Date;

  @ApiProperty({ example: '2027-09-14T17:00:00Z' })
  @Type(() => Date)
  @IsDate()
  endsAt: Date;

  @ApiPropertyOptional({ type: [String], description: 'Who goes. Defaults to you.' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @IsUUID('all', { each: true })
  assigneeIds?: string[];

  @ApiPropertyOptional({ default: true, description: 'Text or email the client, and remind them' })
  @IsOptional()
  @IsBoolean()
  notifyClient?: boolean;

  @ApiPropertyOptional({ default: false, description: 'Book even if someone is busy then' })
  @IsOptional()
  @IsBoolean()
  allowOverlap?: boolean;
}

export class UpdateVisitChecklistItemDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  done?: boolean;

  @ApiPropertyOptional({ nullable: true, maxLength: 1000 })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  note?: string | null;
}

export class CreateVisitItemDto {
  @ApiPropertyOptional({ format: 'uuid', description: 'Client-made id; sending it again is safe' })
  @IsOptional()
  @IsUUID()
  id?: string;

  @ApiPropertyOptional({ format: 'uuid', description: 'The asset; leave out for the whole system' })
  @IsOptional()
  @IsUUID()
  assetId?: string;

  @ApiProperty({
    enum: VISIT_ACTIONS.filter((action) => !['replaced', 'removed', 'added'].includes(action)),
    description: 'Replacing, removing and adding go through the asset register',
  })
  @IsIn(VISIT_ACTIONS.filter((action) => !['replaced', 'removed', 'added'].includes(action)))
  action: VisitAction;

  @ApiPropertyOptional({ example: 'Lamp swapped for 3000 K', maxLength: 2000 })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string;
}

export class CompleteServiceVisitDto {
  @ApiProperty()
  @IsInt()
  version: number;

  @ApiPropertyOptional({ maxLength: 5000, description: 'What was found and done, for the client' })
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  summary?: string;

  @ApiPropertyOptional({ default: true, description: 'Send the client the visit report' })
  @IsOptional()
  @IsBoolean()
  sendReport?: boolean;
}

export class CancelServiceVisitDto {
  @ApiPropertyOptional({ maxLength: 1000 })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  reason?: string;
}

export class ServiceVisitQueryDto {
  @ApiPropertyOptional({ enum: SERVICE_VISIT_STATUSES, description: 'Defaults to open' })
  @IsOptional()
  @IsIn(SERVICE_VISIT_STATUSES)
  status?: ServiceVisitStatus;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  propertyId?: string;

  @ApiPropertyOptional({ description: 'Only visits you are booked on' })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  mine?: boolean;

  @ApiPropertyOptional({ description: 'Only open visits not booked yet' })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  unbooked?: boolean;
}

export class VisitChecklistItemDto {
  @ApiProperty()
  id: string;

  @ApiProperty()
  title: string;

  @ApiProperty()
  done: boolean;

  @ApiPropertyOptional({ nullable: true })
  note: string | null;
}

export class VisitItemDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  assetId: string | null;

  @ApiPropertyOptional({ nullable: true })
  assetName: string | null;

  @ApiPropertyOptional({ nullable: true })
  assetLabel: string | null;

  @ApiProperty({ enum: VISIT_ACTIONS })
  action: VisitAction;

  @ApiPropertyOptional({ nullable: true })
  notes: string | null;

  @ApiProperty()
  createdAt: Date;
}

export class ServiceVisitDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'uuid' })
  propertyId: string;

  @ApiProperty({ format: 'uuid' })
  projectId: string;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  agreementId: string | null;

  @ApiPropertyOptional({ type: ClientSummaryDto, nullable: true })
  client: ClientSummaryDto | null;

  @ApiProperty({ enum: SERVICE_VISIT_KINDS })
  kind: ServiceVisitKind;

  @ApiProperty({ enum: SERVICE_VISIT_STATUSES })
  status: ServiceVisitStatus;

  @ApiProperty()
  title: string;

  @ApiPropertyOptional({ nullable: true })
  dueOn: string | null;

  @ApiPropertyOptional({ type: AppointmentDto, nullable: true, description: 'The booking' })
  appointment: AppointmentDto | null;

  @ApiProperty({ type: [VisitChecklistItemDto] })
  checklist: VisitChecklistItemDto[];

  @ApiProperty({ type: [VisitItemDto], description: 'What was done, asset by asset' })
  items: VisitItemDto[];

  @ApiPropertyOptional({ nullable: true })
  notes: string | null;

  @ApiPropertyOptional({ nullable: true })
  summary: string | null;

  @ApiPropertyOptional({ nullable: true })
  completedAt: Date | null;

  @ApiPropertyOptional({ nullable: true })
  cancelReason: string | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true, description: 'The visit report' })
  documentId: string | null;

  @ApiProperty()
  sendReport: boolean;

  @ApiPropertyOptional({ nullable: true })
  reportSentAt: Date | null;

  @ApiProperty()
  createdAt: Date;

  @ApiProperty()
  version: number;
}
