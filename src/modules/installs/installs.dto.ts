import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDate,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';

import { PageQueryDto } from '../../common/http/pagination.dto.js';
import {
  AS_BUILT_KINDS,
  CREW_ROLES,
  INSTALL_JOB_STATUSES,
  INSTALL_PHOTO_PHASES,
  MATERIAL_ITEM_TYPES,
  type AsBuiltKind,
  type CrewRole,
  type InstallJobStatus,
  type InstallPhotoPhase,
  type MaterialItemType,
} from '../../database/schema/index.js';
import { CreateUploadDto, MediaDto, UploadDto } from '../media/media.dto.js';
import { AppointmentDto } from '../scheduling/appointments.dto.js';

const MAX_PLAN_COORD = 100_000;

// ---- Checklist templates ----

export class ChecklistTemplateItemDto {
  @ApiProperty({ example: 'Call 811 and wait for the utility marks', maxLength: 300 })
  @IsString()
  @Length(1, 300)
  title: string;

  @ApiPropertyOptional({ example: 'Before you dig', maxLength: 100, nullable: true })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(100)
  section?: string | null;

  @ApiPropertyOptional({ default: false, description: 'Must be ticked to complete the job' })
  @IsOptional()
  @IsBoolean()
  required?: boolean;
}

export class CreateChecklistTemplateDto {
  @ApiProperty({ example: 'Standard install', maxLength: 120 })
  @IsString()
  @Length(1, 120)
  name: string;

  @ApiProperty({ type: [ChecklistTemplateItemDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => ChecklistTemplateItemDto)
  items: ChecklistTemplateItemDto[];

  @ApiPropertyOptional({ description: 'New install jobs use it unless told otherwise' })
  @IsOptional()
  @IsBoolean()
  isDefault?: boolean;
}

export class UpdateChecklistTemplateDto {
  @ApiProperty()
  @IsInt()
  version: number;

  @ApiPropertyOptional({ maxLength: 120 })
  @IsOptional()
  @IsString()
  @Length(1, 120)
  name?: string;

  @ApiPropertyOptional({ type: [ChecklistTemplateItemDto] })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => ChecklistTemplateItemDto)
  items?: ChecklistTemplateItemDto[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isDefault?: boolean;
}

export class ChecklistTemplateDto {
  @ApiProperty({ format: 'uuid', nullable: true, description: "Null for Nechtr's built-in list" })
  id: string | null;

  @ApiProperty()
  name: string;

  @ApiProperty({ type: [ChecklistTemplateItemDto] })
  items: ChecklistTemplateItemDto[];

  @ApiProperty()
  isDefault: boolean;

  @ApiProperty()
  version: number;
}

// ---- Install jobs ----

export class CreateInstallJobDto {
  @ApiPropertyOptional({ format: 'uuid', description: 'Client-made id; sending it again is safe' })
  @IsOptional()
  @IsUUID()
  id?: string;

  @ApiPropertyOptional({ maxLength: 200, description: 'Defaults to "Install: <project>"' })
  @IsOptional()
  @IsString()
  @Length(1, 200)
  title?: string;

  @ApiPropertyOptional({ maxLength: 5000 })
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  notes?: string;

  @ApiPropertyOptional({ format: 'uuid', description: 'The crew lead (a team member)' })
  @IsOptional()
  @IsUUID()
  leadId?: string;

  @ApiPropertyOptional({ type: [String], description: 'The rest of the crew' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @IsUUID('all', { each: true })
  crewIds?: string[];

  @ApiPropertyOptional({
    format: 'uuid',
    description:
      "Checklist to copy. Defaults to the company's default, then Nechtr's built-in one.",
  })
  @IsOptional()
  @IsUUID()
  checklistTemplateId?: string;
}

export class UpdateInstallJobDto {
  @ApiProperty()
  @IsInt()
  version: number;

  @ApiPropertyOptional({ maxLength: 200 })
  @IsOptional()
  @IsString()
  @Length(1, 200)
  title?: string;

  @ApiPropertyOptional({ maxLength: 5000, nullable: true })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(5000)
  notes?: string | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true, description: 'Null: no lead' })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsUUID()
  leadId?: string | null;

  @ApiPropertyOptional({ type: [String], description: 'Replaces the rest of the crew' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @IsUUID('all', { each: true })
  crewIds?: string[];
}

export class ScheduleInstallDayDto {
  @ApiPropertyOptional({ format: 'uuid', description: 'Client-made id; sending it again is safe' })
  @IsOptional()
  @IsUUID()
  id?: string;

  @ApiProperty({ example: '2027-01-14T14:00:00Z' })
  @Type(() => Date)
  @IsDate()
  startsAt: Date;

  @ApiProperty({ example: '2027-01-14T23:00:00Z' })
  @Type(() => Date)
  @IsDate()
  endsAt: Date;

  @ApiPropertyOptional({ type: [String], description: 'Who goes. Defaults to the whole crew.' })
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

export class CreateChecklistItemDto {
  @ApiPropertyOptional({ format: 'uuid', description: 'Client-made id; sending it again is safe' })
  @IsOptional()
  @IsUUID()
  id?: string;

  @ApiProperty({ maxLength: 300 })
  @IsString()
  @Length(1, 300)
  title: string;

  @ApiPropertyOptional({ maxLength: 100 })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  section?: string;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  required?: boolean;
}

export class UpdateChecklistItemDto {
  @ApiPropertyOptional({ description: 'Tick or untick it' })
  @IsOptional()
  @IsBoolean()
  done?: boolean;

  @ApiPropertyOptional({ maxLength: 2000, nullable: true })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(2000)
  note?: string | null;
}

export class CreateInstallPhotoDto extends CreateUploadDto {
  @ApiProperty({ enum: INSTALL_PHOTO_PHASES })
  @IsIn(INSTALL_PHOTO_PHASES)
  phase: InstallPhotoPhase;

  @ApiPropertyOptional({ maxLength: 300 })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  caption?: string;

  @ApiPropertyOptional({ format: 'uuid', description: 'The checklist step it proves' })
  @IsOptional()
  @IsUUID()
  checklistItemId?: string;
}

export class CreateMaterialDto {
  @ApiPropertyOptional({ format: 'uuid', description: 'Client-made id; sending it again is safe' })
  @IsOptional()
  @IsUUID()
  id?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  fixtureId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  accessoryId?: string;

  @ApiPropertyOptional({
    maxLength: 300,
    description: 'Required without a fixture or accessory; defaults to its name',
  })
  @IsOptional()
  @IsString()
  @Length(1, 300)
  description?: string;

  @ApiProperty({ description: 'Each, or feet for wire', example: 250 })
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(100_000)
  quantity: number;

  @ApiPropertyOptional({
    maxLength: 20,
    example: 'ft',
    description: "Defaults to the accessory's unit, else each",
  })
  @IsOptional()
  @IsString()
  @Length(1, 20)
  unit?: string;

  @ApiPropertyOptional({ maxLength: 1000 })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  notes?: string;
}

export class CreateAsBuiltChangeDto {
  @ApiPropertyOptional({ format: 'uuid', description: 'Client-made id; sending it again is safe' })
  @IsOptional()
  @IsUUID()
  id?: string;

  @ApiProperty({ enum: AS_BUILT_KINDS })
  @IsIn(AS_BUILT_KINDS)
  kind: AsBuiltKind;

  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'The plan fixture moved, removed or replaced (for added: an id to give the new one)',
  })
  @IsOptional()
  @IsUUID()
  planFixtureId?: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'The catalog fixture added or put in instead',
  })
  @IsOptional()
  @IsUUID()
  fixtureId?: string;

  @ApiPropertyOptional({ description: 'Where it went on the plan, in plan units' })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(MAX_PLAN_COORD)
  x?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(MAX_PLAN_COORD)
  y?: number;

  @ApiPropertyOptional({ maxLength: 120, description: 'For an added fixture ("Oak, north side")' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  label?: string;

  @ApiPropertyOptional({ maxLength: 2000, description: 'Why ("sprinkler head in the way")' })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  note?: string;
}

export class CompleteInstallJobDto {
  @ApiProperty()
  @IsInt()
  version: number;

  @ApiPropertyOptional({ maxLength: 5000 })
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  notes?: string;
}

export class CancelInstallJobDto {
  @ApiProperty()
  @IsInt()
  version: number;

  @ApiPropertyOptional({ maxLength: 1000 })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  reason?: string;
}

export class VersionDto {
  @ApiProperty()
  @IsInt()
  version: number;
}

export class InstallJobQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ enum: INSTALL_JOB_STATUSES })
  @IsOptional()
  @IsIn(INSTALL_JOB_STATUSES)
  status?: InstallJobStatus;

  @ApiPropertyOptional({ description: "Only jobs you're on the crew of" })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  mine?: boolean;
}

export class CrewMemberDto {
  @ApiProperty({ format: 'uuid' })
  userId: string;

  @ApiProperty({ enum: CREW_ROLES })
  role: CrewRole;
}

export class ChecklistItemDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiPropertyOptional({ nullable: true })
  section: string | null;

  @ApiProperty()
  title: string;

  @ApiProperty()
  required: boolean;

  @ApiProperty()
  done: boolean;

  @ApiPropertyOptional({ nullable: true })
  doneAt: Date | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  doneBy: string | null;

  @ApiPropertyOptional({ nullable: true })
  note: string | null;
}

export class ChecklistProgressDto {
  @ApiProperty()
  done: number;

  @ApiProperty()
  total: number;

  @ApiProperty({ description: 'Required steps not ticked yet' })
  requiredLeft: number;
}

export class InstallPhotoDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: INSTALL_PHOTO_PHASES })
  phase: InstallPhotoPhase;

  @ApiPropertyOptional({ nullable: true })
  caption: string | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  checklistItemId: string | null;

  @ApiProperty({ type: MediaDto })
  media: MediaDto;
}

export class InstallPhotoUploadDto extends UploadDto {
  @ApiProperty({ type: InstallPhotoDto })
  photo: InstallPhotoDto;
}

export class MaterialDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: MATERIAL_ITEM_TYPES })
  itemType: MaterialItemType;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  fixtureId: string | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  accessoryId: string | null;

  @ApiProperty()
  description: string;

  @ApiProperty()
  quantity: number;

  @ApiProperty({ enum: ['each', 'ft'] })
  unit: string;

  @ApiPropertyOptional({ nullable: true })
  notes: string | null;
}

export class AsBuiltChangeDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: AS_BUILT_KINDS })
  kind: AsBuiltKind;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  planFixtureId: string | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  fixtureId: string | null;

  @ApiPropertyOptional({ nullable: true })
  x: number | null;

  @ApiPropertyOptional({ nullable: true })
  y: number | null;

  @ApiPropertyOptional({ nullable: true })
  note: string | null;

  @ApiProperty({ description: 'Written into the lighting plan' })
  applied: boolean;

  @ApiProperty()
  createdAt: Date;
}

export class OrderStatusDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  number: number;

  @ApiProperty({ enum: ['draft', 'sent', 'confirmed', 'delivered'] })
  status: string;

  @ApiProperty()
  supplierName: string;
}

export class InstallJobDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'uuid' })
  projectId: string;

  @ApiProperty()
  title: string;

  @ApiProperty({ enum: INSTALL_JOB_STATUSES })
  status: InstallJobStatus;

  @ApiPropertyOptional({ nullable: true })
  notes: string | null;

  @ApiProperty({ type: [CrewMemberDto] })
  crew: CrewMemberDto[];

  @ApiProperty({ type: [AppointmentDto], description: "The project's install days" })
  days: AppointmentDto[];

  @ApiProperty({ type: ChecklistProgressDto })
  progress: ChecklistProgressDto;

  @ApiProperty({ type: [ChecklistItemDto] })
  checklist: ChecklistItemDto[];

  @ApiProperty({ type: [InstallPhotoDto], description: 'Uploaded photos, oldest first' })
  photos: InstallPhotoDto[];

  @ApiProperty({ type: [MaterialDto] })
  materials: MaterialDto[];

  @ApiProperty({ type: [AsBuiltChangeDto] })
  asBuilt: AsBuiltChangeDto[];

  @ApiProperty({
    type: [OrderStatusDto],
    description: "The project's supplier orders (no prices): is everything here?",
  })
  orders: OrderStatusDto[];

  @ApiPropertyOptional({ nullable: true })
  startedAt: Date | null;

  @ApiPropertyOptional({ nullable: true })
  completedAt: Date | null;

  @ApiPropertyOptional({ nullable: true })
  completionNotes: string | null;

  @ApiPropertyOptional({ nullable: true })
  cancelledAt: Date | null;

  @ApiPropertyOptional({ nullable: true })
  cancelReason: string | null;

  @ApiProperty()
  createdAt: Date;

  @ApiProperty()
  version: number;
}

export class InstallJobSummaryDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'uuid' })
  projectId: string;

  @ApiProperty()
  title: string;

  @ApiProperty({ enum: INSTALL_JOB_STATUSES })
  status: InstallJobStatus;

  @ApiProperty({ type: [CrewMemberDto] })
  crew: CrewMemberDto[];

  @ApiProperty({ type: ChecklistProgressDto })
  progress: ChecklistProgressDto;

  @ApiPropertyOptional({ nullable: true, description: 'The next install day still to come' })
  nextDayStartsAt: Date | null;

  @ApiProperty()
  createdAt: Date;

  @ApiProperty()
  version: number;
}

export class InstallJobPageDto {
  @ApiProperty({ type: [InstallJobSummaryDto] })
  items: InstallJobSummaryDto[];

  @ApiPropertyOptional({ nullable: true, type: String })
  nextCursor: string | null;
}
