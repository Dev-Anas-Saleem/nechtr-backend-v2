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
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';

import {
  APPOINTMENT_STATUSES,
  APPOINTMENT_TYPES,
  CONTACT_CHANNELS,
  type AppointmentStatus,
  type AppointmentType,
  type ContactChannel,
} from '../../database/schema/index.js';

/** Statuses an update can set. Cancelling has its own call, because it may tell the client. */
export const SETTABLE_APPOINTMENT_STATUSES = ['scheduled', 'completed', 'no_show'] as const;
export type SettableAppointmentStatus = (typeof SETTABLE_APPOINTMENT_STATUSES)[number];

/** Two weeks: the longest reminder lead time. */
const MAX_REMINDER_MINUTES = 20_160;

const commaList = ({ value }: { value: unknown }) =>
  typeof value === 'string'
    ? value
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean)
    : value;

export class CreateAppointmentDto {
  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Client-made UUID v7 for bookings made offline. Sending it again returns it.',
  })
  @IsOptional()
  @IsUUID()
  id?: string;

  @ApiProperty({ enum: APPOINTMENT_TYPES })
  @IsIn(APPOINTMENT_TYPES)
  type: AppointmentType;

  @ApiPropertyOptional({
    maxLength: 200,
    description: "Shown on calendars. Defaults to the type and the client's name.",
  })
  @IsOptional()
  @IsString()
  @Length(1, 200)
  title?: string;

  @ApiProperty({ example: '2027-01-12T00:30:00Z' })
  @Type(() => Date)
  @IsDate()
  startsAt: Date;

  @ApiProperty({ example: '2027-01-12T01:30:00Z', description: 'After startsAt, within 7 days' })
  @Type(() => Date)
  @IsDate()
  endsAt: Date;

  @ApiPropertyOptional({ format: 'uuid', description: 'Booking a lead marks it booked' })
  @IsOptional()
  @IsUUID()
  leadId?: string;

  @ApiPropertyOptional({ format: 'uuid', description: "Defaults to the project's property" })
  @IsOptional()
  @IsUUID()
  propertyId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  projectId?: string;

  @ApiPropertyOptional({
    type: [String],
    description: 'Team members going. Defaults to you.',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsUUID('all', { each: true })
  assigneeIds?: string[];

  @ApiPropertyOptional({
    maxLength: 300,
    nullable: true,
    description: "Where, when it isn't the client's property",
  })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  location?: string | null;

  @ApiPropertyOptional({ maxLength: 5000, nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  notes?: string | null;

  @ApiPropertyOptional({
    default: true,
    description: 'Text or email the client now, when it moves or is cancelled, and before it',
  })
  @IsOptional()
  @IsBoolean()
  notifyClient?: boolean;

  @ApiPropertyOptional({
    nullable: true,
    default: 1440,
    minimum: 0,
    maximum: MAX_REMINDER_MINUTES,
    description: 'Minutes before the start to remind the client. Null: no reminder.',
  })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsInt()
  @Min(0)
  @Max(MAX_REMINDER_MINUTES)
  reminderMinutes?: number | null;

  @ApiPropertyOptional({
    default: false,
    description: 'Book even if a team member is already busy then',
  })
  @IsOptional()
  @IsBoolean()
  allowOverlap?: boolean;
}

export class UpdateAppointmentDto {
  @ApiPropertyOptional({ enum: APPOINTMENT_TYPES })
  @IsOptional()
  @IsIn(APPOINTMENT_TYPES)
  type?: AppointmentType;

  @ApiPropertyOptional({ maxLength: 200 })
  @IsOptional()
  @IsString()
  @Length(1, 200)
  title?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  startsAt?: Date;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  endsAt?: Date;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsUUID()
  projectId?: string | null;

  @ApiPropertyOptional({ type: [String], description: 'The full list of team members going' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsUUID('all', { each: true })
  assigneeIds?: string[];

  @ApiPropertyOptional({ maxLength: 300, nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  location?: string | null;

  @ApiPropertyOptional({ maxLength: 5000, nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  notes?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  notifyClient?: boolean;

  @ApiPropertyOptional({ nullable: true, minimum: 0, maximum: MAX_REMINDER_MINUTES })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsInt()
  @Min(0)
  @Max(MAX_REMINDER_MINUTES)
  reminderMinutes?: number | null;

  @ApiPropertyOptional({
    enum: SETTABLE_APPOINTMENT_STATUSES,
    description: 'completed or no_show after it happened; scheduled to undo that',
  })
  @IsOptional()
  @IsIn(SETTABLE_APPOINTMENT_STATUSES)
  status?: SettableAppointmentStatus;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  allowOverlap?: boolean;

  @ApiProperty({ description: 'The version you last read. A stale version returns 409.' })
  @IsInt()
  @Min(1)
  version: number;
}

export class CancelAppointmentDto {
  @ApiPropertyOptional({ maxLength: 500, nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string | null;

  @ApiPropertyOptional({
    description: "Tell the client it's off. Defaults to the appointment's notifyClient.",
  })
  @IsOptional()
  @IsBoolean()
  notifyClient?: boolean;

  @ApiProperty({ description: 'The version you last read. A stale version returns 409.' })
  @IsInt()
  @Min(1)
  version: number;
}

export class AppointmentQueryDto {
  @ApiPropertyOptional({
    description:
      'Start of the range. from and to are required unless you filter by lead, project or property.',
  })
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  from?: Date;

  @ApiPropertyOptional({ description: 'End of the range, at most 93 days after from' })
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  to?: Date;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  assigneeId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  leadId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  projectId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  propertyId?: string;

  @ApiPropertyOptional({ enum: APPOINTMENT_STATUSES })
  @IsOptional()
  @IsIn(APPOINTMENT_STATUSES)
  status?: AppointmentStatus;

  @ApiPropertyOptional({ enum: APPOINTMENT_TYPES })
  @IsOptional()
  @IsIn(APPOINTMENT_TYPES)
  type?: AppointmentType;
}

export class BusyQueryDto {
  @ApiProperty()
  @Type(() => Date)
  @IsDate()
  from: Date;

  @ApiProperty({ description: 'At most 31 days after from' })
  @Type(() => Date)
  @IsDate()
  to: Date;

  @ApiPropertyOptional({
    type: String,
    description: 'Comma-separated member ids. Defaults to every active member.',
  })
  @IsOptional()
  @Transform(commaList)
  @IsArray()
  @ArrayMaxSize(50)
  @IsUUID('all', { each: true })
  userIds?: string[];
}

export class AppointmentClientDto {
  @ApiProperty()
  name: string;

  @ApiPropertyOptional({ nullable: true })
  email: string | null;

  @ApiPropertyOptional({ nullable: true })
  phone: string | null;

  @ApiPropertyOptional({ enum: CONTACT_CHANNELS, nullable: true })
  preferredChannel: ContactChannel | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  customerId: string | null;
}

export class AppointmentDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: APPOINTMENT_TYPES })
  type: AppointmentType;

  @ApiProperty({ enum: APPOINTMENT_STATUSES })
  status: AppointmentStatus;

  @ApiProperty()
  title: string;

  @ApiProperty()
  startsAt: Date;

  @ApiProperty()
  endsAt: Date;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  leadId: string | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  propertyId: string | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  projectId: string | null;

  @ApiPropertyOptional({
    type: AppointmentClientDto,
    nullable: true,
    description: "Who it's with: the property's client, else the lead",
  })
  client: AppointmentClientDto | null;

  @ApiPropertyOptional({
    nullable: true,
    description: 'Where: the location if set, else the address of the property or lead',
  })
  where: string | null;

  @ApiPropertyOptional({ nullable: true })
  location: string | null;

  @ApiProperty({ type: [String] })
  assigneeIds: string[];

  @ApiPropertyOptional({ nullable: true })
  notes: string | null;

  @ApiProperty()
  notifyClient: boolean;

  @ApiPropertyOptional({ nullable: true })
  reminderMinutes: number | null;

  @ApiPropertyOptional({ nullable: true, description: 'When the client reminder goes out' })
  reminderDueAt: Date | null;

  @ApiPropertyOptional({ nullable: true, description: 'When the reminder was queued' })
  reminderSentAt: Date | null;

  @ApiPropertyOptional({ nullable: true })
  cancelReason: string | null;

  @ApiProperty()
  version: number;

  @ApiProperty()
  createdAt: Date;

  @ApiProperty()
  updatedAt: Date;
}

export class AppointmentListDto {
  @ApiProperty({ type: [AppointmentDto], description: 'Earliest first, at most 1000' })
  items: AppointmentDto[];
}

export class ScheduleConflictDto {
  @ApiProperty({ format: 'uuid' })
  userId: string;

  @ApiProperty({ format: 'uuid' })
  appointmentId: string;

  @ApiProperty()
  title: string;

  @ApiProperty()
  startsAt: Date;

  @ApiProperty()
  endsAt: Date;
}

export class BusyBlockDto {
  @ApiProperty({ format: 'uuid' })
  appointmentId: string;

  @ApiProperty({ enum: APPOINTMENT_TYPES })
  type: AppointmentType;

  @ApiProperty()
  title: string;

  @ApiProperty()
  startsAt: Date;

  @ApiProperty()
  endsAt: Date;
}

export class MemberBusyDto {
  @ApiProperty({ format: 'uuid' })
  userId: string;

  @ApiProperty({ type: [BusyBlockDto] })
  busy: BusyBlockDto[];
}

export class CalendarFeedDto {
  @ApiProperty({
    description:
      'Paste into Google Calendar ("From URL"), Outlook ("Subscribe from web") or Apple Calendar. Shown once; make a new one if lost.',
  })
  url: string;

  @ApiProperty()
  createdAt: Date;
}

export class CalendarFeedStatusDto {
  @ApiProperty()
  active: boolean;

  @ApiPropertyOptional({ nullable: true })
  createdAt: Date | null;

  @ApiPropertyOptional({ nullable: true, description: 'Last time a calendar app fetched it' })
  lastUsedAt: Date | null;
}
