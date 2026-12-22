import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsEmail,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
} from 'class-validator';

import { MESSAGE_STATUSES } from '../../database/schema/index.js';
import { COMPANY_ROLES, type CompanyRole } from '../authz/permissions.js';

/** Everyone but owner, so an invite link never hands over the company. */
export const INVITABLE_ROLES = COMPANY_ROLES.filter((role) => role !== 'owner');

export class CreateInviteDto {
  @ApiProperty({ example: 'mike@glowlighting.example', maxLength: 320 })
  @IsEmail()
  @MaxLength(320)
  email: string;

  @ApiProperty({
    enum: INVITABLE_ROLES,
    description: 'To add an owner, invite an admin and change their role once they have joined',
  })
  @IsIn(INVITABLE_ROLES)
  role: CompanyRole;
}

export class InviteDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  email: string;

  @ApiProperty({ enum: INVITABLE_ROLES })
  role: string;

  @ApiProperty({ enum: ['pending', 'expired'], description: 'An expired invite can be resent' })
  status: 'pending' | 'expired';

  @ApiProperty({ description: 'The link in the email, to share another way' })
  acceptUrl: string;

  @ApiPropertyOptional({
    enum: MESSAGE_STATUSES,
    nullable: true,
    description: 'Whether the latest email went out',
  })
  emailStatus: string | null;

  @ApiProperty()
  expiresAt: Date;

  @ApiProperty()
  lastSentAt: Date;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  invitedBy: string | null;

  @ApiProperty()
  createdAt: Date;
}

/** What the person who was invited sees. */
export class InvitationDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  companyName: string;

  @ApiProperty({ enum: INVITABLE_ROLES })
  role: string;

  @ApiProperty({ description: 'The address it was sent to' })
  email: string;

  @ApiPropertyOptional({ nullable: true })
  inviterName: string | null;

  @ApiProperty()
  expiresAt: Date;
}

export class AnswerInvitationDto {
  @ApiPropertyOptional({ description: 'From the invite link' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  token?: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'From GET /v1/me/invitations, when there is no token',
  })
  @IsOptional()
  @IsUUID()
  invitationId?: string;
}

export class JoinedCompanyDto {
  @ApiProperty({ format: 'uuid', description: 'Send it as X-Company-Id from now on' })
  companyId: string;

  @ApiProperty()
  companyName: string;

  @ApiProperty({ enum: COMPANY_ROLES })
  role: string;
}

export class UpdateMemberDto {
  @ApiProperty({ enum: COMPANY_ROLES, description: 'Only an owner can make or change an owner' })
  @IsIn(COMPANY_ROLES)
  role: CompanyRole;

  @ApiProperty({ description: 'The version you last read. A stale version returns 409.' })
  @IsInt()
  @Min(1)
  version: number;
}
