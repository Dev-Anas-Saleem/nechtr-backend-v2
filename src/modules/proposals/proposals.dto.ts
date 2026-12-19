import { ApiProperty, ApiPropertyOptional, OmitType, PartialType } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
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

import { DocumentSentDto, SendDocumentDto } from '../client-links/client-links.dto.js';
import { ClientSummaryDto } from '../customers/customers.dto.js';
import { DocumentDto } from '../documents/documents.dto.js';

/** Good, better, best, and one more for a phased or premium choice. */
export const MAX_PROPOSAL_OPTIONS = 4;

export const PROPOSAL_VIEW_STATUSES = [
  'draft',
  'sent',
  'expired',
  'signed',
  'declined',
  'withdrawn',
] as const;
export type ProposalViewStatus = (typeof PROPOSAL_VIEW_STATUSES)[number];

export const MATERIAL_COST_SOURCES = ['bom', 'manual', 'none'] as const;
export type MaterialCostSource = (typeof MATERIAL_COST_SOURCES)[number];

export class ProposalOptionInputDto {
  @ApiProperty({ example: 'Better', minLength: 1, maxLength: 80 })
  @IsString()
  @Length(1, 80)
  name: string;

  @ApiPropertyOptional({
    nullable: true,
    maxLength: 2000,
    example: 'Brass fixtures on the front, the two oaks and the walkway, with a smart timer',
  })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string | null;

  @ApiPropertyOptional({
    format: 'uuid',
    nullable: true,
    description:
      "A BOM of the proposal's project: its lines are what the client sees, priced at the best supplier",
  })
  @IsOptional()
  @IsUUID()
  bomId?: string | null;

  @ApiPropertyOptional({
    nullable: true,
    minimum: 0,
    description:
      'What the materials cost you, in cents, instead of the BOM at supplier prices. Null to use the BOM.',
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1_000_000_000)
  materialCostCents?: number | null;

  @ApiPropertyOptional({ minimum: 0, maximum: 10_000, default: 0 })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(10_000)
  laborHours?: number;

  @ApiPropertyOptional({ minimum: 0, default: 0, description: 'Off the subtotal, in cents' })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1_000_000_000)
  discountCents?: number;
}

export class CreateProposalDto {
  @ApiPropertyOptional({
    maxLength: 200,
    description: 'Defaults to "Lighting proposal: <project name>"',
  })
  @IsOptional()
  @IsString()
  @Length(1, 200)
  title?: string;

  @ApiPropertyOptional({ maxLength: 5000, description: 'A note to the client at the top' })
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  intro?: string;

  @ApiPropertyOptional({
    maxLength: 20_000,
    description: "Defaults to the company's proposal terms",
  })
  @IsOptional()
  @IsString()
  @MaxLength(20_000)
  terms?: string;

  @ApiPropertyOptional({
    minimum: 1,
    maximum: 365,
    description: "Days the client has to sign once it is sent. Defaults to the company's setting.",
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(365)
  validDays?: number;

  @ApiPropertyOptional({
    type: [ProposalOptionInputDto],
    maxItems: MAX_PROPOSAL_OPTIONS,
    description: 'The options in the order the client sees them',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_PROPOSAL_OPTIONS)
  @ValidateNested({ each: true })
  @Type(() => ProposalOptionInputDto)
  options?: ProposalOptionInputDto[];

  @ApiPropertyOptional({
    minimum: 0,
    description: 'Index in `options` of the one to highlight to the client',
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(MAX_PROPOSAL_OPTIONS - 1)
  recommendedOption?: number;
}

export class UpdateProposalDto extends PartialType(
  OmitType(CreateProposalDto, ['options', 'recommendedOption', 'intro', 'terms'] as const),
) {
  @ApiPropertyOptional({ nullable: true, maxLength: 5000 })
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  intro?: string | null;

  @ApiPropertyOptional({ nullable: true, maxLength: 20_000 })
  @IsOptional()
  @IsString()
  @MaxLength(20_000)
  terms?: string | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true, description: 'One of its options' })
  @IsOptional()
  @IsUUID()
  recommendedOptionId?: string | null;

  @ApiProperty({ description: 'The version you last read. A stale version returns 409.' })
  @IsInt()
  @Min(1)
  version: number;
}

export class CreateProposalOptionDto extends ProposalOptionInputDto {
  @ApiPropertyOptional({
    minimum: 0,
    description: 'Where it goes among the options, from 0. Defaults to last.',
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(MAX_PROPOSAL_OPTIONS - 1)
  position?: number;
}

export class UpdateProposalOptionDto extends PartialType(CreateProposalOptionDto) {
  @ApiProperty({ description: 'The version you last read. A stale version returns 409.' })
  @IsInt()
  @Min(1)
  version: number;
}

export class ProposalPriceDto {
  @ApiProperty({ description: 'What the materials cost you. Never shown to the client.' })
  materialCostCents: number;

  @ApiProperty({ description: 'Your markup on materials. Never shown to the client.' })
  markupCents: number;

  @ApiProperty({ description: 'Materials as the client sees them: cost plus markup' })
  materialsCents: number;

  @ApiProperty()
  laborCents: number;

  @ApiProperty()
  subtotalCents: number;

  @ApiProperty()
  discountCents: number;

  @ApiProperty()
  taxCents: number;

  @ApiProperty()
  totalCents: number;

  @ApiProperty({ description: 'Due when the client signs' })
  depositCents: number;
}

export class ProposalItemDto {
  @ApiProperty({ example: 'Brass bullet spot' })
  name: string;

  @ApiPropertyOptional({ nullable: true, example: 'Kichler 15384' })
  detail: string | null;

  @ApiProperty()
  quantity: number;

  @ApiProperty({ enum: ['each', 'ft'] })
  unit: string;
}

export class ProposalOptionDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  position: number;

  @ApiProperty()
  name: string;

  @ApiPropertyOptional({ nullable: true })
  description: string | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  bomId: string | null;

  @ApiPropertyOptional({ nullable: true, description: 'The cost typed in by hand, if any' })
  materialCostCents: number | null;

  @ApiProperty({
    enum: MATERIAL_COST_SOURCES,
    description:
      'bom: the BOM at the best supplier; manual: typed in; none: no BOM, or no supplier prices it',
  })
  materialCostSource: MaterialCostSource;

  @ApiProperty({
    description: 'BOM lines no supplier has a price for: the material cost leaves them out',
  })
  unpricedLines: number;

  @ApiProperty()
  laborHours: number;

  @ApiProperty()
  discountCents: number;

  @ApiProperty({ type: [ProposalItemDto], description: 'Live from the BOM while a draft' })
  items: ProposalItemDto[];

  @ApiProperty({
    type: ProposalPriceDto,
    description: "Live from the company's settings while a draft; as sent afterwards",
  })
  price: ProposalPriceDto;

  @ApiProperty()
  recommended: boolean;

  @ApiProperty()
  version: number;
}

export class ProposalDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'uuid' })
  projectId: string;

  @ApiPropertyOptional({ type: ClientSummaryDto, nullable: true })
  client: ClientSummaryDto | null;

  @ApiProperty({ example: 1001 })
  number: number;

  @ApiProperty()
  title: string;

  @ApiPropertyOptional({ nullable: true })
  intro: string | null;

  @ApiPropertyOptional({ nullable: true })
  terms: string | null;

  @ApiProperty()
  validDays: number;

  @ApiProperty({
    enum: PROPOSAL_VIEW_STATUSES,
    description: 'expired: sent, not signed, and past validUntil',
  })
  status: ProposalViewStatus;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  recommendedOptionId: string | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true, description: 'The proposal it replaced' })
  revisionOf: string | null;

  @ApiProperty({ example: 'USD' })
  currency: string;

  @ApiProperty({ type: [ProposalOptionDto] })
  options: ProposalOptionDto[];

  @ApiPropertyOptional({ nullable: true })
  sentAt: Date | null;

  @ApiPropertyOptional({ nullable: true })
  validUntil: Date | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true, description: 'The PDF the client got' })
  documentId: string | null;

  @ApiPropertyOptional({
    format: 'uuid',
    nullable: true,
    description: 'The signed copy, with its signature certificate',
  })
  signedDocumentId: string | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  acceptedOptionId: string | null;

  @ApiPropertyOptional({ nullable: true })
  signedAt: Date | null;

  @ApiPropertyOptional({ nullable: true })
  declinedAt: Date | null;

  @ApiPropertyOptional({ nullable: true })
  declineReason: string | null;

  @ApiPropertyOptional({ nullable: true })
  withdrawnAt: Date | null;

  @ApiProperty()
  version: number;

  @ApiProperty()
  createdAt: Date;

  @ApiProperty()
  updatedAt: Date;
}

export class SendProposalDto extends SendDocumentDto {
  @ApiPropertyOptional({
    minimum: 1,
    maximum: 365,
    description:
      'How long the link works. Defaults to the longer of the server setting (30) and the days left to sign.',
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(365)
  declare expiresInDays?: number;
}

export class ProposalSentDto extends DocumentSentDto {
  @ApiProperty({ type: ProposalDto })
  proposal: ProposalDto;

  @ApiProperty({ type: DocumentDto, description: 'The PDF; follow it until ready' })
  document: DocumentDto;
}
