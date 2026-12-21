import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsInt, IsOptional, IsString, Length, Max, MaxLength, Min } from 'class-validator';

import { CLIENT_LINK_PURPOSES, type ClientLinkPurpose } from '../../database/schema/index.js';
import { JobDto } from '../jobs/jobs.controller.js';
import { MessageDto } from '../notifications/messages.dto.js';

export const SEND_CHANNELS = ['email', 'sms', 'link'] as const;
export type SendChannel = (typeof SEND_CHANNELS)[number];

export class SendDocumentDto {
  @ApiPropertyOptional({
    enum: SEND_CHANNELS,
    description:
      "email or sms send the link; link only makes one (to show as a QR code or share by hand). Defaults to the client's preferred channel, else email, else sms.",
  })
  @IsOptional()
  @IsIn(SEND_CHANNELS)
  channel?: SendChannel;

  @ApiPropertyOptional({
    description: "Send to this address or number instead of the client's",
    maxLength: 320,
  })
  @IsOptional()
  @IsString()
  @Length(3, 320)
  to?: string;

  @ApiPropertyOptional({ description: 'A personal note put above the link', maxLength: 1000 })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  note?: string;

  @ApiPropertyOptional({
    minimum: 1,
    maximum: 365,
    description: 'Defaults to the server setting (30)',
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(365)
  expiresInDays?: number;
}

export class ClientLinkDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ description: 'The link to give the client. Works without signing in.' })
  url: string;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  documentId: string | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  proposalId: string | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  invoiceId: string | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  customerId: string | null;

  @ApiProperty()
  expiresAt: Date;

  @ApiPropertyOptional({ nullable: true })
  revokedAt: Date | null;

  @ApiProperty()
  viewCount: number;

  @ApiPropertyOptional({ nullable: true })
  firstViewedAt: Date | null;

  @ApiPropertyOptional({ nullable: true })
  lastViewedAt: Date | null;

  @ApiProperty()
  createdAt: Date;
}

export class DocumentSentDto {
  @ApiProperty({ type: ClientLinkDto })
  link: ClientLinkDto;

  @ApiPropertyOptional({ type: MessageDto, nullable: true, description: 'Null for channel link' })
  message: MessageDto | null;

  @ApiPropertyOptional({ type: JobDto, nullable: true })
  job: JobDto | null;
}

export class PublicCompanyDto {
  @ApiProperty()
  name: string;

  @ApiPropertyOptional({ nullable: true })
  logoUrl: string | null;

  @ApiPropertyOptional({ nullable: true })
  contactEmail: string | null;

  @ApiPropertyOptional({ nullable: true })
  contactPhone: string | null;

  @ApiPropertyOptional({ nullable: true })
  website: string | null;
}

export class PublicDocumentDto {
  @ApiProperty()
  title: string;

  @ApiProperty()
  kind: string;

  @ApiPropertyOptional({ nullable: true })
  pageCount: number | null;

  @ApiProperty({ description: 'Short-lived PDF link' })
  downloadUrl: string;
}

/** What a homeowner's link shows. Nothing here identifies other clients or internal ids. */
export class PublicLinkDto {
  @ApiProperty({
    enum: CLIENT_LINK_PURPOSES,
    description:
      'document: show the PDF. proposal: show GET /v1/public/links/{token}/proposal, where the client picks an option and signs.',
  })
  purpose: ClientLinkPurpose;

  @ApiProperty({ type: PublicCompanyDto })
  company: PublicCompanyDto;

  @ApiPropertyOptional({
    type: PublicDocumentDto,
    nullable: true,
    description: "Null while a proposal's PDF is still being made",
  })
  document: PublicDocumentDto | null;

  @ApiPropertyOptional({ nullable: true, description: "The client's name, to greet them" })
  clientName: string | null;

  @ApiProperty()
  expiresAt: Date;
}
