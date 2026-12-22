import { ApiProperty, ApiPropertyOptional, OmitType, PartialType } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsEmail,
  IsIn,
  IsInt,
  IsISO31661Alpha2,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';

import { PageQueryDto } from '../../common/http/pagination.dto.js';
import {
  CONTACT_CHANNELS,
  LEAD_FORM_THEMES,
  LEAD_SOURCE_KINDS,
  LEAD_STATUSES,
  PROJECT_STAGES,
  type ContactChannel,
  type LeadFormTheme,
  type LeadSourceKind,
  type LeadStatus,
  type ProjectStage,
} from '../../database/schema/index.js';

/** Statuses people set by hand. booked follows an appointment; converted follows convert. */
export const SETTABLE_LEAD_STATUSES = ['new', 'contacted', 'booked', 'lost'] as const;
export type SettableLeadStatus = (typeof SETTABLE_LEAD_STATUSES)[number];

/** Contact and address fields shared by the team's form and the public website form. */
export class LeadContactDto {
  @ApiProperty({ example: 'Pat Johnson', minLength: 1, maxLength: 200 })
  @IsString()
  @Length(1, 200)
  name: string;

  @ApiPropertyOptional({ example: 'pat@example.com', nullable: true })
  @IsOptional()
  @ValidateIf((_, value) => value !== null && value !== '')
  @IsEmail()
  @MaxLength(320)
  email?: string | null;

  @ApiPropertyOptional({ example: '+15125550100', nullable: true, maxLength: 50 })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  phone?: string | null;

  @ApiPropertyOptional({ example: '12 Oak Lane', nullable: true, maxLength: 200 })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  addressLine1?: string | null;

  @ApiPropertyOptional({ nullable: true, maxLength: 200 })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  addressLine2?: string | null;

  @ApiPropertyOptional({ example: 'Austin', nullable: true, maxLength: 100 })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  city?: string | null;

  @ApiPropertyOptional({ example: 'TX', nullable: true, maxLength: 100 })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  region?: string | null;

  @ApiPropertyOptional({ example: '78701', nullable: true, maxLength: 20 })
  @IsOptional()
  @IsString()
  @MaxLength(20)
  postalCode?: string | null;

  @ApiPropertyOptional({ example: 'US', default: 'US', description: 'ISO 3166-1 alpha-2' })
  @IsOptional()
  @IsISO31661Alpha2()
  country?: string;

  @ApiPropertyOptional({
    nullable: true,
    maxLength: 5000,
    description: 'What they asked for, in their words',
  })
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  message?: string | null;
}

export class CreateLeadDto extends LeadContactDto {
  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Client-made UUID v7 for leads taken offline. Sending it again returns the lead.',
  })
  @IsOptional()
  @IsUUID()
  id?: string;

  @ApiPropertyOptional({ enum: CONTACT_CHANNELS, nullable: true })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsIn(CONTACT_CHANNELS)
  preferredChannel?: ContactChannel | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsUUID()
  sourceId?: string | null;

  @ApiPropertyOptional({
    format: 'uuid',
    nullable: true,
    description: "Team member working it. Defaults to the source's default owner, then to you.",
  })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsUUID()
  ownerId?: string | null;

  @ApiPropertyOptional({ nullable: true, maxLength: 5000 })
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  notes?: string | null;
}

export class UpdateLeadDto extends PartialType(OmitType(CreateLeadDto, ['id'] as const)) {
  @ApiPropertyOptional({
    enum: SETTABLE_LEAD_STATUSES,
    description: 'converted comes only from POST .../convert',
  })
  @IsOptional()
  @IsIn(SETTABLE_LEAD_STATUSES)
  status?: SettableLeadStatus;

  @ApiPropertyOptional({ nullable: true, maxLength: 500, description: 'Why it was lost' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  lostReason?: string | null;

  @ApiProperty({ description: 'The version you last read. A stale version returns 409.' })
  @IsInt()
  @Min(1)
  version: number;
}

export class LeadQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ enum: LEAD_STATUSES })
  @IsOptional()
  @IsIn(LEAD_STATUSES)
  status?: LeadStatus;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  ownerId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  sourceId?: string;

  @ApiPropertyOptional({ description: 'Matches name, email, phone or city' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  q?: string;
}

export class ConvertLeadDto {
  @ApiProperty({ description: 'The version you last read. A stale version returns 409.' })
  @IsInt()
  @Min(1)
  version: number;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'An existing client to attach to, instead of making a new one from the lead',
  })
  @IsOptional()
  @IsUUID()
  customerId?: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description: "One of that client's properties, instead of making one from the lead's address",
  })
  @IsOptional()
  @IsUUID()
  propertyId?: string;

  @ApiPropertyOptional({ default: true, description: 'Also start a project at the property' })
  @IsOptional()
  @IsBoolean()
  createProject: boolean = true;

  @ApiPropertyOptional({
    maxLength: 200,
    description: 'Project name. Defaults to "<client name> lighting".',
  })
  @IsOptional()
  @IsString()
  @Length(1, 200)
  projectName?: string;

  @ApiPropertyOptional({ enum: PROJECT_STAGES, default: 'design' })
  @IsOptional()
  @IsIn(PROJECT_STAGES)
  stage?: ProjectStage;
}

export class LeadDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: LEAD_STATUSES })
  status: LeadStatus;

  @ApiProperty()
  statusChangedAt: Date;

  @ApiProperty()
  name: string;

  @ApiPropertyOptional({ nullable: true })
  email: string | null;

  @ApiPropertyOptional({ nullable: true })
  phone: string | null;

  @ApiPropertyOptional({ enum: CONTACT_CHANNELS, nullable: true })
  preferredChannel: ContactChannel | null;

  @ApiPropertyOptional({ nullable: true })
  addressLine1: string | null;

  @ApiPropertyOptional({ nullable: true })
  addressLine2: string | null;

  @ApiPropertyOptional({ nullable: true })
  city: string | null;

  @ApiPropertyOptional({ nullable: true })
  region: string | null;

  @ApiPropertyOptional({ nullable: true })
  postalCode: string | null;

  @ApiProperty()
  country: string;

  @ApiPropertyOptional({ nullable: true, description: 'One line, for lists' })
  formattedAddress: string | null;

  @ApiPropertyOptional({ nullable: true })
  message: string | null;

  @ApiPropertyOptional({
    nullable: true,
    example: 'https://glowco.example/quote?utm_source=google',
    description: 'Web page the form was on, with its ad campaign tags',
  })
  pageUrl: string | null;

  @ApiPropertyOptional({ nullable: true })
  notes: string | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  sourceId: string | null;

  @ApiPropertyOptional({ nullable: true })
  sourceName: string | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  ownerId: string | null;

  @ApiPropertyOptional({ nullable: true })
  lostReason: string | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  customerId: string | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  propertyId: string | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  projectId: string | null;

  @ApiPropertyOptional({ nullable: true })
  convertedAt: Date | null;

  @ApiProperty()
  version: number;

  @ApiProperty()
  createdAt: Date;

  @ApiProperty()
  updatedAt: Date;
}

export class LeadPageDto {
  @ApiProperty({ type: [LeadDto] })
  items: LeadDto[];

  @ApiPropertyOptional({ nullable: true })
  nextCursor: string | null;
}

/** Lead counts per status, for the pipeline board's column headers. */
export class LeadPipelineDto {
  @ApiProperty({ example: { new: 4, contacted: 2, booked: 1, converted: 9, lost: 3 } })
  counts: Record<LeadStatus, number>;
}

/** The ready-made form's look. Null puts a field back to its default. */
export class UpdateLeadFormSettingsDto {
  @ApiPropertyOptional({ example: 'Request a quote', nullable: true, maxLength: 100 })
  @IsOptional()
  @IsString()
  @Length(1, 100)
  heading?: string | null;

  @ApiPropertyOptional({ nullable: true, maxLength: 500, description: 'A line under the heading' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  intro?: string | null;

  @ApiPropertyOptional({
    example: 'What would you like to light up?',
    nullable: true,
    maxLength: 100,
    description: 'The question above the message box',
  })
  @IsOptional()
  @IsString()
  @Length(1, 100)
  messageLabel?: string | null;

  @ApiPropertyOptional({ example: 'Send request', nullable: true, maxLength: 40 })
  @IsOptional()
  @IsString()
  @Length(1, 40)
  buttonLabel?: string | null;

  @ApiPropertyOptional({
    nullable: true,
    maxLength: 500,
    description: 'Shown after sending, when there is no thank-you page',
  })
  @IsOptional()
  @IsString()
  @Length(1, 500)
  successMessage?: string | null;

  @ApiPropertyOptional({ example: '#F6B73C', nullable: true, description: 'Button color, #RRGGBB' })
  @IsOptional()
  @Matches(/^#[0-9a-f]{6}$/i, { message: 'accentColor must look like #F6B73C' })
  accentColor?: string | null;

  @ApiPropertyOptional({ enum: LEAD_FORM_THEMES, nullable: true })
  @IsOptional()
  @IsIn(LEAD_FORM_THEMES)
  theme?: LeadFormTheme | null;

  @ApiPropertyOptional({ nullable: true, description: 'Ask for the address of the property' })
  @IsOptional()
  @IsBoolean()
  askAddress?: boolean | null;
}

export class LeadFormSettingsDto {
  @ApiProperty()
  heading: string;

  @ApiPropertyOptional({ nullable: true })
  intro: string | null;

  @ApiProperty()
  messageLabel: string;

  @ApiProperty()
  buttonLabel: string;

  @ApiProperty()
  successMessage: string;

  @ApiProperty({ example: '#F6B73C' })
  accentColor: string;

  @ApiProperty({ enum: LEAD_FORM_THEMES })
  theme: LeadFormTheme;

  @ApiProperty()
  askAddress: boolean;
}

export class CreateLeadSourceDto {
  @ApiProperty({ example: 'Website form', minLength: 1, maxLength: 100 })
  @IsString()
  @Length(1, 100)
  name: string;

  @ApiProperty({ enum: LEAD_SOURCE_KINDS })
  @IsIn(LEAD_SOURCE_KINDS)
  kind: LeadSourceKind;

  @ApiPropertyOptional({
    default: false,
    description: 'Give it a public form address for the website',
  })
  @IsOptional()
  @IsBoolean()
  publicForm?: boolean;

  @ApiPropertyOptional({
    nullable: true,
    example: 'https://glowco.example/thanks',
    description: 'https page a browser goes to after the form is sent',
  })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(500)
  thankYouUrl?: string | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsUUID()
  defaultOwnerId?: string | null;

  @ApiPropertyOptional({
    type: UpdateLeadFormSettingsDto,
    description: 'Wording and look of the ready-made form. Fields left out keep their value.',
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => UpdateLeadFormSettingsDto)
  form?: UpdateLeadFormSettingsDto;
}

export class UpdateLeadSourceDto extends PartialType(
  OmitType(CreateLeadSourceDto, ['kind', 'publicForm'] as const),
) {
  @ApiPropertyOptional({ description: 'Inactive sources take no form posts and leave pickers' })
  @IsOptional()
  @IsBoolean()
  active?: boolean;

  @ApiProperty({ description: 'The version you last read. A stale version returns 409.' })
  @IsInt()
  @Min(1)
  version: number;
}

export class LeadSourceDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;

  @ApiProperty({ enum: LEAD_SOURCE_KINDS })
  kind: LeadSourceKind;

  @ApiPropertyOptional({
    nullable: true,
    description:
      'Address the website form posts to. Opened in a browser it shows the ready-made form, so it can be shared as a link or QR code. Null when the source has no public form.',
  })
  formUrl: string | null;

  @ApiPropertyOptional({
    nullable: true,
    example:
      '<script src="https://api.nechtr.com/v1/public/lead-forms/FORM_KEY/embed.js" async></script>',
    description: 'Paste into a website where the form should appear',
  })
  embedCode: string | null;

  @ApiProperty({ type: LeadFormSettingsDto })
  form: LeadFormSettingsDto;

  @ApiPropertyOptional({ nullable: true })
  thankYouUrl: string | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  defaultOwnerId: string | null;

  @ApiProperty()
  active: boolean;

  @ApiProperty()
  version: number;

  @ApiProperty()
  createdAt: Date;
}

/**
 * What a website form sends. Works as JSON or as a plain HTML form post
 * (application/x-www-form-urlencoded), so a contractor's site needs no code.
 */
export class PublicLeadFormDto extends LeadContactDto {
  @ApiPropertyOptional({
    description: 'Spam trap: hide this field with CSS. Bots fill it in; people leave it empty.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  _gotcha?: string;

  @ApiPropertyOptional({
    maxLength: 4000,
    description: 'Web page the form is on. Kept without its query, except ad campaign tags.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  pageUrl?: string;
}

export class PublicLeadReceivedDto {
  @ApiProperty({ example: true })
  received: true;
}
