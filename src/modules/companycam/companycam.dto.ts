import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsNotEmpty, IsOptional, IsString, Matches, MaxLength } from 'class-validator';

import { PageQueryDto } from '../../common/http/pagination.dto.js';

export const COMPANYCAM_STATES = [
  'not_connected',
  'active',
  'needs_reconnect',
  'disconnected',
] as const;
export type CompanyCamState = (typeof COMPANYCAM_STATES)[number];

export class CompanyCamStatusDto {
  @ApiProperty({ description: 'False when this server has no CompanyCam app set up' })
  available: boolean;

  @ApiProperty({
    enum: COMPANYCAM_STATES,
    description: 'needs_reconnect: CompanyCam no longer accepts the sign-in; connect again',
  })
  status: CompanyCamState;

  @ApiPropertyOptional({ nullable: true, example: 'Glow Co' })
  accountName: string | null;

  @ApiPropertyOptional({ nullable: true })
  connectedAt: Date | null;

  @ApiProperty({
    description: 'New photos arrive within seconds. When false they arrive with the regular check.',
  })
  liveUpdates: boolean;
}

export class CompanyCamAuthorizeDto {
  @ApiProperty({
    description:
      'Open this in the browser. After approval CompanyCam returns to the app with `code` and `state` in the address; send both to complete.',
  })
  authorizeUrl: string;
}

export class CompleteCompanyCamDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  code: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  state: string;
}

export class CompanyCamProjectQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ description: 'Part of the name or address', example: 'Oak Hill' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  q?: string;
}

export class CompanyCamProjectDto {
  @ApiProperty({ example: '94772883' })
  id: string;

  @ApiProperty()
  name: string;

  @ApiPropertyOptional({ nullable: true })
  address: string | null;

  @ApiPropertyOptional({ nullable: true })
  photoCount: number | null;

  @ApiPropertyOptional({ nullable: true, description: 'Its page in CompanyCam' })
  url: string | null;

  @ApiProperty()
  archived: boolean;
}

export class CompanyCamProjectPageDto {
  @ApiProperty({ type: [CompanyCamProjectDto] })
  items: CompanyCamProjectDto[];

  @ApiPropertyOptional({ nullable: true })
  nextCursor: string | null;
}

export class LinkCompanyCamProjectDto {
  @ApiProperty({ description: 'The CompanyCam project id', example: '94772883' })
  @IsString()
  @Matches(/^\d{1,20}$/)
  companyCamProjectId: string;

  @ApiPropertyOptional({ default: true, description: 'Keep bringing in new photos' })
  @IsOptional()
  @IsBoolean()
  autoSync?: boolean;
}

export class CompanyCamLinkDto {
  @ApiProperty({ format: 'uuid' })
  projectId: string;

  @ApiProperty()
  companyCamProjectId: string;

  @ApiProperty()
  name: string;

  @ApiPropertyOptional({ nullable: true })
  address: string | null;

  @ApiPropertyOptional({ nullable: true })
  url: string | null;

  @ApiProperty()
  autoSync: boolean;

  @ApiProperty({ description: 'A sync is waiting or running' })
  syncing: boolean;

  @ApiPropertyOptional({ nullable: true })
  lastSyncedAt: Date | null;

  @ApiPropertyOptional({ nullable: true, description: 'Why the last sync did not finish' })
  lastError: string | null;

  @ApiProperty({ description: "Photos brought in; they are in the project's media" })
  photosImported: number;

  @ApiProperty({ description: 'Photos left out: too large, or a format renders cannot use' })
  photosSkipped: number;

  @ApiProperty({ description: 'The most photos a project takes in from CompanyCam' })
  photoLimit: number;
}
