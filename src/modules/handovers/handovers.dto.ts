import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDate,
  IsEmail,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

import {
  HANDOVER_STATUSES,
  PUNCH_ITEM_STATUSES,
  type HandoverStatus,
  type PunchItemStatus,
} from '../../database/schema/index.js';
import { AppointmentDto } from '../scheduling/appointments.dto.js';

export class HandoverControlDto {
  @ApiProperty({ example: 'Transformer 1 timer', maxLength: 120 })
  @IsString()
  @Length(1, 120)
  name: string;

  @ApiProperty({ example: 'Photocell on at dusk, off at 11 PM', maxLength: 500 })
  @IsString()
  @Length(1, 500)
  setting: string;
}

export class CreateHandoverDto {
  @ApiPropertyOptional({ format: 'uuid', description: 'Client-made id; sending it again is safe' })
  @IsOptional()
  @IsUUID()
  id?: string;

  @ApiPropertyOptional({ type: [HandoverControlDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => HandoverControlDto)
  controls?: HandoverControlDto[];

  @ApiPropertyOptional({ maxLength: 5000 })
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  notes?: string;
}

export class UpdateHandoverDto {
  @ApiProperty()
  @IsInt()
  version: number;

  @ApiPropertyOptional({ type: [HandoverControlDto], description: 'Replaces the whole list' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => HandoverControlDto)
  controls?: HandoverControlDto[];

  @ApiPropertyOptional({ maxLength: 5000, nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  notes?: string | null;
}

export class ScheduleWalkthroughDto {
  @ApiPropertyOptional({ format: 'uuid', description: 'Client-made id; sending it again is safe' })
  @IsOptional()
  @IsUUID()
  id?: string;

  @ApiProperty({ example: '2027-03-04T01:30:00Z', description: 'After dark' })
  @Type(() => Date)
  @IsDate()
  startsAt: Date;

  @ApiProperty({ example: '2027-03-04T02:30:00Z' })
  @Type(() => Date)
  @IsDate()
  endsAt: Date;

  @ApiPropertyOptional({ type: [String], description: 'Who goes. Defaults to the install crew.' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @IsUUID('all', { each: true })
  assigneeIds?: string[];

  @ApiPropertyOptional({ maxLength: 5000 })
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  notes?: string;

  @ApiPropertyOptional({ default: true, description: 'Text or email the client, and remind them' })
  @IsOptional()
  @IsBoolean()
  notifyClient?: boolean;

  @ApiPropertyOptional({ default: false, description: 'Book even if someone is busy then' })
  @IsOptional()
  @IsBoolean()
  allowOverlap?: boolean;
}

export class SetAimingDto {
  @ApiPropertyOptional({ minimum: 0, maximum: 359, nullable: true, description: 'Where it points' })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(359)
  aimDeg?: number | null;

  @ApiPropertyOptional({ example: 36, nullable: true, description: 'Beam spread, degrees' })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 1 })
  @Min(1)
  @Max(180)
  beamDeg?: number | null;

  @ApiPropertyOptional({ minimum: 1, maximum: 100, nullable: true })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100)
  brightnessPct?: number | null;

  @ApiPropertyOptional({ example: 'MR16 LED 4 W', maxLength: 120, nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  lamp?: string | null;

  @ApiPropertyOptional({ example: 2700, nullable: true })
  @IsOptional()
  @IsInt()
  @Min(1000)
  @Max(10_000)
  colorTempK?: number | null;

  @ApiPropertyOptional({ maxLength: 2000, nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string | null;
}

export class CreatePunchItemDto {
  @ApiPropertyOptional({ format: 'uuid', description: 'Client-made id; sending it again is safe' })
  @IsOptional()
  @IsUUID()
  id?: string;

  @ApiProperty({ example: 'Re-aim the oak uplight off the window', maxLength: 300 })
  @IsString()
  @Length(1, 300)
  title: string;

  @ApiPropertyOptional({ maxLength: 2000 })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string;
}

export class UpdatePunchItemDto {
  @ApiPropertyOptional({ description: 'Fixed (true) or open again (false)' })
  @IsOptional()
  @IsBoolean()
  done?: boolean;

  @ApiPropertyOptional({ maxLength: 300 })
  @IsOptional()
  @IsString()
  @Length(1, 300)
  title?: string;

  @ApiPropertyOptional({ maxLength: 2000, nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string | null;
}

export class SignHandoverDto {
  @ApiProperty({ example: 'Pat Johnson', minLength: 2, maxLength: 200 })
  @IsString()
  @Length(2, 200)
  signerName: string;

  @ApiPropertyOptional({
    example: 'pat@example.com',
    description: "Where the pack goes. Defaults to the client's email or phone.",
  })
  @IsOptional()
  @IsEmail()
  @MaxLength(320)
  signerEmail?: string;

  @ApiPropertyOptional({
    description:
      'A drawn signature as a PNG data URL (data:image/png;base64,...), at most 60 KB. Without it the typed name is the signature.',
    maxLength: 90_000,
  })
  @IsOptional()
  @IsString()
  @MaxLength(90_000)
  signatureImage?: string;

  @ApiProperty({ description: 'The client agreed to `consentText`. Must be true.' })
  @IsBoolean()
  agree: boolean;

  @ApiPropertyOptional({
    default: false,
    description: 'Sign off with punch items still open; they stay on the list as follow-ups.',
  })
  @IsOptional()
  @IsBoolean()
  acceptOpenItems?: boolean;

  @ApiPropertyOptional({ default: true, description: 'Send the pack to the client when ready' })
  @IsOptional()
  @IsBoolean()
  sendPack?: boolean;
}

// ---- Responses ----

export class AimingDto {
  @ApiProperty()
  planFixtureId: string;

  @ApiPropertyOptional({ nullable: true })
  fixtureId: string | null;

  @ApiPropertyOptional({ nullable: true })
  label: string | null;

  @ApiPropertyOptional({ nullable: true })
  aimDeg: number | null;

  @ApiPropertyOptional({ nullable: true })
  beamDeg: number | null;

  @ApiPropertyOptional({ nullable: true })
  brightnessPct: number | null;

  @ApiPropertyOptional({ nullable: true })
  lamp: string | null;

  @ApiPropertyOptional({ nullable: true })
  colorTempK: number | null;

  @ApiPropertyOptional({ nullable: true })
  notes: string | null;

  @ApiProperty()
  updatedAt: Date;
}

export class HandoverFixtureDto {
  @ApiProperty({ description: 'The plan fixture' })
  planFixtureId: string;

  @ApiProperty()
  fixtureId: string;

  @ApiProperty({ example: 'Brass bullet spot' })
  fixtureName: string;

  @ApiPropertyOptional({ nullable: true })
  label: string | null;

  @ApiPropertyOptional({ type: AimingDto, nullable: true, description: 'Null until aimed' })
  aiming: AimingDto | null;
}

export class PunchItemDto {
  @ApiProperty()
  id: string;

  @ApiProperty()
  title: string;

  @ApiPropertyOptional({ nullable: true })
  notes: string | null;

  @ApiProperty({ enum: PUNCH_ITEM_STATUSES })
  status: PunchItemStatus;

  @ApiPropertyOptional({ nullable: true })
  doneAt: Date | null;

  @ApiPropertyOptional({ nullable: true })
  doneBy: string | null;

  @ApiProperty()
  createdAt: Date;
}

export class HandoverSignoffDto {
  @ApiProperty()
  signerName: string;

  @ApiPropertyOptional({ nullable: true })
  signerEmail: string | null;

  @ApiProperty({ enum: ['typed', 'drawn'] })
  method: 'typed' | 'drawn';

  @ApiProperty()
  openPunchItems: number;

  @ApiProperty()
  summarySha256: string;

  @ApiProperty()
  signedBy: string;

  @ApiProperty()
  signedAt: Date;
}

export class HandoverDto {
  @ApiProperty()
  id: string;

  @ApiProperty()
  projectId: string;

  @ApiProperty()
  installJobId: string;

  @ApiProperty({ enum: HANDOVER_STATUSES })
  status: HandoverStatus;

  @ApiProperty({ type: [HandoverControlDto] })
  controls: HandoverControlDto[];

  @ApiPropertyOptional({ nullable: true })
  notes: string | null;

  @ApiProperty({ type: [AppointmentDto], description: 'Walkthrough appointments of the project' })
  walkthroughs: AppointmentDto[];

  @ApiProperty({
    type: [HandoverFixtureDto],
    description: 'Every fixture on the plan, with how it was aimed',
  })
  fixtures: HandoverFixtureDto[];

  @ApiProperty({ type: [PunchItemDto] })
  punchItems: PunchItemDto[];

  @ApiProperty({ description: 'The words the client agrees to by signing off' })
  consentText: string;

  @ApiPropertyOptional({ type: HandoverSignoffDto, nullable: true })
  signoff: HandoverSignoffDto | null;

  @ApiPropertyOptional({ nullable: true, description: 'The handover pack, once signed off' })
  documentId: string | null;

  @ApiProperty()
  sendPack: boolean;

  @ApiPropertyOptional({ nullable: true })
  packSentAt: Date | null;

  @ApiPropertyOptional({ nullable: true })
  completedAt: Date | null;

  @ApiProperty()
  createdAt: Date;

  @ApiProperty()
  version: number;
}
