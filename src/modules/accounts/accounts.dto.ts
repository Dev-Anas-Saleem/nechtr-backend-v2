import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  Equals,
  IsArray,
  IsIn,
  IsOptional,
  IsUUID,
  ValidateIf,
  ValidateNested,
} from 'class-validator';

import { COMPANY_ROLES } from '../authz/permissions.js';

export const COMPANY_ACTIONS = ['transfer', 'close'] as const;
export type CompanyAction = (typeof COMPANY_ACTIONS)[number];

export class CompanyDecisionDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  companyId: string;

  @ApiProperty({
    enum: COMPANY_ACTIONS,
    description:
      'transfer: make another active member the owner. close: nobody can use the company any more, and its data is erased after the waiting time.',
  })
  @IsIn(COMPANY_ACTIONS)
  action: CompanyAction;

  @ApiPropertyOptional({ format: 'uuid', description: 'transfer only: the new owner' })
  @ValidateIf((decision: CompanyDecisionDto) => decision.action === 'transfer')
  @IsUUID()
  newOwnerUserId?: string;
}

export class DeleteAccountDto {
  @ApiProperty({ enum: ['DELETE'], description: 'Exactly DELETE, so it can’t happen by accident' })
  @Equals('DELETE')
  confirm: 'DELETE';

  @ApiPropertyOptional({
    type: [CompanyDecisionDto],
    description: 'One for each company the preview marks `decisionRequired`',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => CompanyDecisionDto)
  companies?: CompanyDecisionDto[];
}

export class PossibleOwnerDto {
  @ApiProperty({ format: 'uuid' })
  userId: string;

  @ApiPropertyOptional({ nullable: true, type: String })
  displayName: string | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  email: string | null;

  @ApiProperty({ enum: COMPANY_ROLES })
  role: string;
}

export class DeletionCompanyDto {
  @ApiProperty({ format: 'uuid' })
  companyId: string;

  @ApiProperty()
  companyName: string;

  @ApiProperty({ enum: COMPANY_ROLES })
  role: string;

  @ApiProperty({
    description:
      'True when you are the only owner: choose to hand the company over or close it. Otherwise you simply leave it.',
  })
  decisionRequired: boolean;

  @ApiProperty({
    type: [PossibleOwnerDto],
    description: 'Who can take it over. Empty when you are the only member: it can only close.',
  })
  possibleOwners: PossibleOwnerDto[];

  @ApiProperty({ description: 'Closing it also ends its paid Nechtr subscription, at once' })
  hasPaidSubscription: boolean;
}

export class AccountDeletionPreviewDto {
  @ApiPropertyOptional({ nullable: true, type: String, description: 'Whose account this is' })
  email: string | null;

  @ApiProperty({ type: [DeletionCompanyDto] })
  companies: DeletionCompanyDto[];

  @ApiProperty({ type: [String], description: 'Show these before asking to confirm' })
  deleted: string[];

  @ApiProperty({ type: [String], description: 'What is kept and why. Show these too.' })
  kept: string[];

  @ApiProperty({ description: 'Days until a closed company is erased for good' })
  companyEraseAfterDays: number;

  @ApiProperty()
  supportEmail: string;
}

export class ClosedCompanyDto {
  @ApiProperty({ format: 'uuid' })
  companyId: string;

  @ApiProperty()
  companyName: string;

  @ApiProperty({ description: 'Everything the company holds is erased after this' })
  eraseAfter: Date;
}

export class AccountDeletedDto {
  @ApiProperty({
    description: 'Done. Sign out now; the sign-in itself is removed within a few minutes.',
  })
  deletedAt: Date;

  @ApiProperty({ type: [ClosedCompanyDto] })
  closedCompanies: ClosedCompanyDto[];
}

export class CompanyClosureDto extends ClosedCompanyDto {
  @ApiProperty()
  closedAt: Date;

  @ApiProperty({ format: 'uuid', description: 'The owner who closed it' })
  closedBy: string;

  @ApiPropertyOptional({ nullable: true, type: String, description: 'Why the last try failed' })
  lastError: string | null;
}

export class RestoreCompanyDto {
  @ApiProperty({
    format: 'uuid',
    description:
      'Who will own it: a person signed in to Nechtr. The old owner signs up again first (GET /v1/admin/users finds them).',
  })
  @IsUUID()
  ownerUserId: string;
}
