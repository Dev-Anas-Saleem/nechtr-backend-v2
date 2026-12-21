import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';

import { PageQueryDto } from '../../common/http/pagination.dto.js';
import {
  INVOICE_KINDS,
  PAYMENT_METHODS,
  PAYMENT_STATUSES,
  type InvoiceKind,
  type PaymentMethod,
  type PaymentStatus,
} from '../../database/schema/index.js';
import { DocumentSentDto, PublicCompanyDto } from '../client-links/client-links.dto.js';
import { ClientSummaryDto } from '../customers/customers.dto.js';
import { INVOICE_VIEW_STATUSES, type InvoiceViewStatus } from './invoice-math.js';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_CENTS = 100_000_000;

/** Ways to record a payment by hand; card and bank payments come through Stripe. */
export const MANUAL_PAYMENT_METHODS = ['cash', 'check', 'other'] as const;
export type ManualPaymentMethod = (typeof MANUAL_PAYMENT_METHODS)[number];

export class PaymentAccountDto {
  @ApiProperty({ description: 'A Stripe account is set up for this company' })
  connected: boolean;

  @ApiPropertyOptional({ nullable: true, type: String, description: 'acct_..., for support' })
  stripeAccountId: string | null;

  @ApiProperty({ description: 'Clients can pay online now' })
  chargesEnabled: boolean;

  @ApiProperty()
  payoutsEnabled: boolean;

  @ApiProperty({ description: 'The onboarding form is finished (Stripe may still be checking it)' })
  detailsSubmitted: boolean;

  @ApiProperty({ type: [String], description: 'What Stripe still needs, when anything' })
  requirementsDue: string[];

  @ApiPropertyOptional({ nullable: true, type: String })
  country: string | null;

  @ApiProperty({
    description: "Nechtr's fee on each online payment, in basis points (100 = 1%)",
    example: 0,
  })
  platformFeeBps: number;
}

export class InvoiceLineInputDto {
  @ApiProperty({ example: 'Service visit: replace two path light lamps', maxLength: 300 })
  @IsString()
  @MinLength(1)
  @MaxLength(300)
  description: string;

  @ApiProperty({ example: 1, minimum: 0.01, maximum: 100000 })
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(100_000)
  quantity: number;

  @ApiProperty({ example: 12500, description: 'Price of one, in cents' })
  @IsInt()
  @Min(0)
  @Max(MAX_CENTS)
  unitPriceCents: number;
}

export class InvoiceLineDto {
  @ApiProperty()
  description: string;

  @ApiProperty()
  quantity: number;

  @ApiProperty()
  unitPriceCents: number;

  @ApiProperty()
  amountCents: number;
}

export class CreateInvoiceDto {
  @ApiProperty({
    enum: ['progress', 'other'],
    description: 'Proposal deposits and balances: use from-proposal',
  })
  @IsIn(['progress', 'other'])
  kind: Extract<InvoiceKind, 'progress' | 'other'>;

  @ApiPropertyOptional({ maxLength: 200 })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  title?: string;

  @ApiProperty({ type: [InvoiceLineInputDto], minItems: 1, maxItems: 100 })
  @ValidateNested({ each: true })
  @Type(() => InvoiceLineInputDto)
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  lines: InvoiceLineInputDto[];

  @ApiPropertyOptional({ example: 8.25, minimum: 0, maximum: 100, default: 0 })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  @Max(100)
  taxRatePercent?: number;

  @ApiPropertyOptional({ maxLength: 2000 })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string;

  @ApiPropertyOptional({ example: '2027-01-15', description: 'Pay by (YYYY-MM-DD)' })
  @IsOptional()
  @Matches(DATE, { message: 'dueOn must be YYYY-MM-DD' })
  dueOn?: string;

  @ApiPropertyOptional({ default: true, description: 'Let the client pay by card or bank online' })
  @IsOptional()
  @IsBoolean()
  allowOnlinePayment?: boolean;
}

export class InvoiceFromProposalDto {
  @ApiProperty({ format: 'uuid', description: 'A signed proposal of this project' })
  @IsUUID()
  proposalId: string;

  @ApiProperty({
    enum: ['deposit', 'progress', 'final'],
    description:
      'deposit: the deposit the client signed for. progress: a part payment (give amountCents). final: everything not yet invoiced.',
  })
  @IsIn(['deposit', 'progress', 'final'])
  kind: Extract<InvoiceKind, 'deposit' | 'progress' | 'final'>;

  @ApiPropertyOptional({ description: 'Progress payments only, in cents' })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(MAX_CENTS)
  amountCents?: number;

  @ApiPropertyOptional({ maxLength: 2000 })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string;

  @ApiPropertyOptional({ example: '2027-01-15' })
  @IsOptional()
  @Matches(DATE, { message: 'dueOn must be YYYY-MM-DD' })
  dueOn?: string;
}

export class UpdateInvoiceDto {
  @ApiProperty({ description: 'The version you last read (409 if someone changed it since)' })
  @IsInt()
  @Min(1)
  version: number;

  @ApiPropertyOptional({ maxLength: 200 })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  title?: string;

  @ApiPropertyOptional({ type: [InvoiceLineInputDto], description: 'Not for proposal invoices' })
  @IsOptional()
  @ValidateNested({ each: true })
  @Type(() => InvoiceLineInputDto)
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  lines?: InvoiceLineInputDto[];

  @ApiPropertyOptional({ minimum: 0, maximum: 100 })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  @Max(100)
  taxRatePercent?: number;

  @ApiPropertyOptional({ nullable: true, maxLength: 2000 })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string | null;

  @ApiPropertyOptional({ nullable: true, example: '2027-01-15' })
  @IsOptional()
  @Matches(DATE, { message: 'dueOn must be YYYY-MM-DD' })
  dueOn?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  allowOnlinePayment?: boolean;
}

export class VoidInvoiceDto {
  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class RecordPaymentDto {
  @ApiProperty({ example: 150000, description: 'In cents; at most what is still owed' })
  @IsInt()
  @Min(1)
  @Max(MAX_CENTS)
  amountCents: number;

  @ApiProperty({ enum: MANUAL_PAYMENT_METHODS })
  @IsIn(MANUAL_PAYMENT_METHODS)
  method: ManualPaymentMethod;

  @ApiPropertyOptional({ example: 'Check 1042', maxLength: 100 })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  reference?: string;

  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;

  @ApiPropertyOptional({ description: 'When it was paid; defaults to now' })
  @IsOptional()
  @IsDateString()
  receivedAt?: string;
}

export class InvoiceQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ enum: INVOICE_VIEW_STATUSES })
  @IsOptional()
  @IsIn(INVOICE_VIEW_STATUSES)
  status?: InvoiceViewStatus;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  projectId?: string;
}

export class PaymentDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  amountCents: number;

  @ApiProperty()
  currency: string;

  @ApiProperty({ enum: PAYMENT_METHODS })
  method: PaymentMethod;

  @ApiProperty({ enum: PAYMENT_STATUSES })
  status: PaymentStatus;

  @ApiProperty({ description: 'Paid online through Stripe' })
  online: boolean;

  @ApiPropertyOptional({ nullable: true, type: String })
  reference: string | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  note: string | null;

  @ApiProperty()
  platformFeeCents: number;

  @ApiProperty()
  refundedCents: number;

  @ApiProperty()
  receivedAt: Date;

  @ApiPropertyOptional({ nullable: true, type: String })
  failureMessage: string | null;
}

export class InvoiceDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'uuid' })
  projectId: string;

  @ApiPropertyOptional({ type: ClientSummaryDto, nullable: true })
  client: ClientSummaryDto | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true, type: String })
  proposalId: string | null;

  @ApiProperty({ enum: INVOICE_KINDS })
  kind: InvoiceKind;

  @ApiPropertyOptional({ nullable: true, type: Number, description: 'Set when issued' })
  number: number | null;

  @ApiProperty()
  title: string;

  @ApiProperty({ enum: INVOICE_VIEW_STATUSES })
  status: InvoiceViewStatus;

  @ApiProperty()
  currency: string;

  @ApiProperty({ type: [InvoiceLineDto] })
  lines: InvoiceLineDto[];

  @ApiProperty()
  taxRatePercent: number;

  @ApiProperty()
  subtotalCents: number;

  @ApiProperty()
  taxCents: number;

  @ApiProperty()
  totalCents: number;

  @ApiProperty()
  amountPaidCents: number;

  @ApiProperty({ description: 'Still owed' })
  balanceCents: number;

  @ApiPropertyOptional({ nullable: true, type: String })
  notes: string | null;

  @ApiPropertyOptional({ nullable: true, type: String, example: '2027-01-15' })
  dueOn: string | null;

  @ApiProperty()
  allowOnlinePayment: boolean;

  @ApiPropertyOptional({ nullable: true, type: Date })
  issuedAt: Date | null;

  @ApiPropertyOptional({ nullable: true, type: Date })
  paidAt: Date | null;

  @ApiPropertyOptional({ nullable: true, type: Date })
  voidedAt: Date | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  voidReason: string | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true, type: String, description: 'The PDF' })
  documentId: string | null;

  @ApiProperty({ type: [PaymentDto] })
  payments: PaymentDto[];

  @ApiProperty()
  version: number;

  @ApiProperty()
  createdAt: Date;

  @ApiProperty()
  updatedAt: Date;
}

export class InvoicePageDto {
  @ApiProperty({ type: [InvoiceDto] })
  items: InvoiceDto[];

  @ApiPropertyOptional({ nullable: true, type: String })
  nextCursor: string | null;
}

export class InvoiceSentDto extends DocumentSentDto {
  @ApiProperty({ type: InvoiceDto })
  invoice: InvoiceDto;
}

export class PublicInvoiceDto {
  @ApiProperty({ type: PublicCompanyDto })
  company: PublicCompanyDto;

  @ApiPropertyOptional({ nullable: true, type: String })
  clientName: string | null;

  @ApiProperty()
  number: number;

  @ApiProperty()
  title: string;

  @ApiProperty({ enum: INVOICE_KINDS })
  kind: InvoiceKind;

  @ApiProperty({ enum: INVOICE_VIEW_STATUSES })
  status: InvoiceViewStatus;

  @ApiProperty()
  currency: string;

  @ApiProperty({ type: [InvoiceLineDto] })
  lines: InvoiceLineDto[];

  @ApiProperty()
  subtotalCents: number;

  @ApiProperty()
  taxCents: number;

  @ApiProperty()
  totalCents: number;

  @ApiProperty()
  amountPaidCents: number;

  @ApiProperty()
  balanceCents: number;

  @ApiPropertyOptional({ nullable: true, type: String })
  notes: string | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  dueOn: string | null;

  @ApiProperty()
  issuedAt: Date;

  @ApiPropertyOptional({ nullable: true, type: Date })
  paidAt: Date | null;

  @ApiProperty({ description: 'The Pay button can be shown' })
  canPayOnline: boolean;

  @ApiPropertyOptional({ nullable: true, type: String, description: 'The PDF, once ready' })
  documentUrl: string | null;
}
