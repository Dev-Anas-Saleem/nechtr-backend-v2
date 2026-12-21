import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsTimeZone,
  IsUUID,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

import {
  CONTROLLER_COMMAND_KINDS,
  CONTROLLER_COMMAND_STATUSES,
  CONTROLLER_CONNECTIONS,
  CONTROLLER_STATUSES,
  SCHEDULE_SYNC_STATES,
  SCHEDULE_TRIGGERS,
  type ControllerCommandKind,
  type ControllerCommandStatus,
  type ControllerConnection,
  type ControllerStatus,
  type ScheduleSyncState,
  type ScheduleTrigger,
} from '../../database/schema/index.js';
import { ClientSummaryDto } from '../customers/customers.dto.js';

const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Commands a person can send; sync_schedules is sent by saving schedules. */
export const SENDABLE_COMMANDS = ['set_zones', 'all_on', 'all_off', 'refresh'] as const;
export type SendableCommand = (typeof SENDABLE_COMMANDS)[number];

// ---- Providers ----

export class ControlProviderDto {
  @ApiProperty({ example: 'fake' })
  id: string;

  @ApiProperty({ example: 'Demo controller (development only)' })
  label: string;
}

// ---- Controllers ----

export class LinkControllerDto {
  @ApiPropertyOptional({ format: 'uuid', description: 'Client-made id; sending it again is safe' })
  @IsOptional()
  @IsUUID()
  id?: string;

  @ApiProperty({ example: 'fake', description: 'From GET /v1/control-providers' })
  @IsString()
  @Length(2, 32)
  provider: string;

  @ApiProperty({ example: 'FAKE-4CH-0001', description: 'As printed on the controller' })
  @IsString()
  @Length(3, 64)
  serialNumber: string;

  @ApiProperty({ example: '123456', description: 'The pairing code on the controller or its box' })
  @IsString()
  @Matches(/^[A-Za-z0-9-]{4,32}$/, { message: 'pairingCode must be 4 to 32 letters or digits' })
  pairingCode: string;

  @ApiPropertyOptional({ example: 'Garage controller', maxLength: 120 })
  @IsOptional()
  @IsString()
  @Length(1, 120)
  name?: string;

  @ApiPropertyOptional({ format: 'uuid', description: 'The job that installed it' })
  @IsOptional()
  @IsUUID()
  projectId?: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'The controller already in the asset register. Left out, one is added to the register.',
  })
  @IsOptional()
  @IsUUID()
  assetId?: string;

  @ApiPropertyOptional({ example: 'Garage wall, left of the panel', maxLength: 200 })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  location?: string;
}

export class UpdateControllerDto {
  @ApiProperty()
  @IsInt()
  version: number;

  @ApiPropertyOptional({ maxLength: 120 })
  @IsOptional()
  @IsString()
  @Length(1, 120)
  name?: string;

  @ApiPropertyOptional({ example: 'America/Chicago', description: "The controller's clock zone" })
  @IsOptional()
  @IsTimeZone()
  timezone?: string;

  @ApiPropertyOptional({ nullable: true, maxLength: 2000 })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string | null;
}

export class UnlinkControllerDto {
  @ApiPropertyOptional({ example: 'Client sold the house', maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class ControllerQueryDto {
  @ApiPropertyOptional({ enum: CONTROLLER_CONNECTIONS })
  @IsOptional()
  @IsIn(CONTROLLER_CONNECTIONS)
  connection?: ControllerConnection;

  @ApiPropertyOptional({ enum: CONTROLLER_STATUSES, default: 'linked' })
  @IsOptional()
  @IsIn(CONTROLLER_STATUSES)
  status?: ControllerStatus;
}

export class ControllerZoneDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ example: 1 })
  channel: number;

  @ApiProperty({ example: 'Front yard' })
  name: string;

  @ApiPropertyOptional({ format: 'uuid', nullable: true, description: 'Lighting plan zone' })
  planZoneId: string | null;

  @ApiProperty()
  dimmable: boolean;

  @ApiPropertyOptional({ nullable: true, description: 'As last reported; null before that' })
  on: boolean | null;

  @ApiPropertyOptional({ nullable: true, minimum: 0, maximum: 100 })
  level: number | null;

  @ApiPropertyOptional({ nullable: true })
  stateAt: Date | null;

  @ApiProperty()
  version: number;
}

export class UpdateZoneDto {
  @ApiProperty()
  @IsInt()
  version: number;

  @ApiPropertyOptional({ example: 'Front yard', maxLength: 120 })
  @IsOptional()
  @IsString()
  @Length(1, 120)
  name?: string;

  @ApiPropertyOptional({
    format: 'uuid',
    nullable: true,
    description: "A zone of the job's lighting plan (null to clear)",
  })
  @IsOptional()
  @IsUUID()
  planZoneId?: string | null;
}

export class ControllerDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'uuid' })
  propertyId: string;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  projectId: string | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true, description: 'In the asset register' })
  assetId: string | null;

  @ApiProperty({ example: 'fake' })
  provider: string;

  @ApiProperty()
  serialNumber: string;

  @ApiProperty()
  name: string;

  @ApiPropertyOptional({ nullable: true })
  model: string | null;

  @ApiPropertyOptional({ nullable: true })
  firmware: string | null;

  @ApiProperty({ example: 'America/Chicago' })
  timezone: string;

  @ApiProperty({ enum: CONTROLLER_STATUSES })
  status: ControllerStatus;

  @ApiProperty({ enum: CONTROLLER_CONNECTIONS })
  connection: ControllerConnection;

  @ApiPropertyOptional({ nullable: true })
  lastSeenAt: Date | null;

  @ApiPropertyOptional({ nullable: true })
  offlineSince: Date | null;

  @ApiProperty({ enum: SCHEDULE_SYNC_STATES })
  scheduleSync: ScheduleSyncState;

  @ApiPropertyOptional({ nullable: true })
  scheduleSyncError: string | null;

  @ApiPropertyOptional({ nullable: true })
  schedulesSyncedAt: Date | null;

  @ApiProperty()
  linkedAt: Date;

  @ApiPropertyOptional({ nullable: true })
  unlinkedAt: Date | null;

  @ApiPropertyOptional({ nullable: true })
  unlinkReason: string | null;

  @ApiPropertyOptional({ nullable: true })
  notes: string | null;

  @ApiProperty({ type: [ControllerZoneDto] })
  zones: ControllerZoneDto[];

  @ApiPropertyOptional({ type: ClientSummaryDto, nullable: true })
  client: ClientSummaryDto | null;

  @ApiProperty()
  version: number;
}

// ---- Commands ----

export class ZoneChangeDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  zoneId: string;

  @ApiProperty()
  @IsBoolean()
  on: boolean;

  @ApiPropertyOptional({ minimum: 0, maximum: 100, description: 'Dimmable zones only' })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100)
  level?: number;
}

export class SendCommandDto {
  @ApiProperty({ enum: SENDABLE_COMMANDS })
  @IsIn(SENDABLE_COMMANDS)
  kind: SendableCommand;

  @ApiPropertyOptional({ type: [ZoneChangeDto], description: 'For set_zones' })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(64)
  @ValidateNested({ each: true })
  @Type(() => ZoneChangeDto)
  zones?: ZoneChangeDto[];

  @ApiPropertyOptional({ minimum: 1, maximum: 100, description: 'For all_on: dimmable zones' })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100)
  level?: number;
}

export class ControllerCommandDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'uuid' })
  controllerId: string;

  @ApiProperty({ enum: CONTROLLER_COMMAND_KINDS })
  kind: ControllerCommandKind;

  @ApiProperty({ type: Object, example: { zones: [{ zoneId: '…', on: true, level: 80 }] } })
  payload: Record<string, unknown>;

  @ApiProperty({ enum: CONTROLLER_COMMAND_STATUSES })
  status: ControllerCommandStatus;

  @ApiPropertyOptional({ nullable: true })
  error: string | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  jobId: string | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true, description: 'Null when sent by Nechtr' })
  requestedBy: string | null;

  @ApiProperty()
  createdAt: Date;

  @ApiPropertyOptional({ nullable: true })
  completedAt: Date | null;
}

export class CommandQueryDto {
  @ApiPropertyOptional({ default: 50, minimum: 1, maximum: 200 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  limit?: number;
}

// ---- Schedules ----

export class ScheduleTriggerDto {
  @ApiProperty({ enum: SCHEDULE_TRIGGERS })
  @IsIn(SCHEDULE_TRIGGERS)
  trigger: ScheduleTrigger;

  @ApiPropertyOptional({ example: '23:00', description: 'HH:MM, for trigger time' })
  @IsOptional()
  @Matches(CLOCK, { message: 'time must be HH:MM' })
  time?: string;

  @ApiPropertyOptional({
    default: 0,
    minimum: -240,
    maximum: 240,
    description: 'Minutes after (or, negative, before) sunset or sunrise',
  })
  @IsOptional()
  @IsInt()
  @Min(-240)
  @Max(240)
  offsetMinutes?: number;
}

export class CreateScheduleDto {
  @ApiProperty({ example: 'Dusk to 11', maxLength: 120 })
  @IsString()
  @Length(1, 120)
  name: string;

  @ApiPropertyOptional({
    type: [Number],
    example: [0, 1, 2, 3, 4, 5, 6],
    description: '0 = Sunday to 6 = Saturday; default every day',
  })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(7)
  @ArrayUnique()
  @IsInt({ each: true })
  @Min(0, { each: true })
  @Max(6, { each: true })
  days?: number[];

  @ApiProperty({ type: ScheduleTriggerDto, example: { trigger: 'sunset', offsetMinutes: 15 } })
  @ValidateNested()
  @Type(() => ScheduleTriggerDto)
  on: ScheduleTriggerDto;

  @ApiProperty({ type: ScheduleTriggerDto, example: { trigger: 'time', time: '23:00' } })
  @ValidateNested()
  @Type(() => ScheduleTriggerDto)
  off: ScheduleTriggerDto;

  @ApiPropertyOptional({ default: 100, minimum: 1, maximum: 100 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100)
  level?: number;

  @ApiPropertyOptional({ type: [String], description: 'Zones it runs; empty or left out = all' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(64)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  zoneIds?: string[];

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  active?: boolean;
}

export class UpdateScheduleDto {
  @ApiProperty()
  @IsInt()
  version: number;

  @ApiPropertyOptional({ maxLength: 120 })
  @IsOptional()
  @IsString()
  @Length(1, 120)
  name?: string;

  @ApiPropertyOptional({ type: [Number] })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(7)
  @ArrayUnique()
  @IsInt({ each: true })
  @Min(0, { each: true })
  @Max(6, { each: true })
  days?: number[];

  @ApiPropertyOptional({ type: ScheduleTriggerDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => ScheduleTriggerDto)
  on?: ScheduleTriggerDto;

  @ApiPropertyOptional({ type: ScheduleTriggerDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => ScheduleTriggerDto)
  off?: ScheduleTriggerDto;

  @ApiPropertyOptional({ minimum: 1, maximum: 100 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100)
  level?: number;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(64)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  zoneIds?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  active?: boolean;
}

export class ScheduleTriggerViewDto {
  @ApiProperty({ enum: SCHEDULE_TRIGGERS })
  trigger: ScheduleTrigger;

  @ApiPropertyOptional({ nullable: true })
  time: string | null;

  @ApiProperty()
  offsetMinutes: number;
}

export class ControllerScheduleDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'uuid' })
  controllerId: string;

  @ApiProperty()
  name: string;

  @ApiProperty()
  active: boolean;

  @ApiProperty({ type: [Number] })
  days: number[];

  @ApiProperty({ type: ScheduleTriggerViewDto })
  on: ScheduleTriggerViewDto;

  @ApiProperty({ type: ScheduleTriggerViewDto })
  off: ScheduleTriggerViewDto;

  @ApiProperty()
  level: number;

  @ApiProperty({ type: [String], description: 'Empty = all zones' })
  zoneIds: string[];

  @ApiProperty()
  version: number;
}

export class ControllerDetailDto extends ControllerDto {
  @ApiProperty({ type: [ControllerScheduleDto] })
  schedules: ControllerScheduleDto[];

  @ApiProperty({ type: [ControllerCommandDto], description: 'The last 20' })
  recentCommands: ControllerCommandDto[];
}

export class SchedulePreviewQueryDto {
  @ApiPropertyOptional({ default: 7, minimum: 1, maximum: 31 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(31)
  days?: number;
}

export class ScheduleRunDto {
  @ApiProperty({ format: 'uuid' })
  scheduleId: string;

  @ApiProperty()
  name: string;

  @ApiProperty({ example: '2027-03-04', description: 'The local day it switches on' })
  date: string;

  @ApiPropertyOptional({ nullable: true })
  onAt: Date | null;

  @ApiPropertyOptional({ nullable: true })
  offAt: Date | null;

  @ApiPropertyOptional({ nullable: true })
  note: string | null;
}
