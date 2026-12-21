import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';

import { RequirePermissions } from '../authz/decorators.js';
import { StripeRedirectDto } from '../billing/billing.dto.js';
import { ClientLinkDto, SendDocumentDto } from '../client-links/client-links.dto.js';
import { InvoicesService } from './invoices.service.js';
import { PaymentAccountsService } from './payment-accounts.service.js';
import {
  CreateInvoiceDto,
  InvoiceDto,
  InvoiceFromProposalDto,
  InvoicePageDto,
  InvoiceQueryDto,
  InvoiceSentDto,
  PaymentAccountDto,
  RecordPaymentDto,
  UpdateInvoiceDto,
  VoidInvoiceDto,
} from './payments.dto.js';

@ApiTags('invoices')
@Controller({ version: '1' })
export class InvoicesController {
  constructor(private readonly invoices: InvoicesService) {}

  @Post('projects/:projectId/invoices/from-proposal')
  @RequirePermissions('invoice.edit')
  @ApiOperation({
    summary: 'Draft the deposit, a progress payment or the balance of a signed proposal',
  })
  @ApiCreatedResponse({ type: InvoiceDto })
  @ApiConflictResponse({
    description:
      'proposal_not_signed, no_deposit, deposit_already_invoiced, already_fully_invoiced, amount_required, amount_too_high',
  })
  createFromProposal(
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Body() body: InvoiceFromProposalDto,
  ): Promise<InvoiceDto> {
    return this.invoices.createFromProposal(projectId, body);
  }

  @Post('projects/:projectId/invoices')
  @RequirePermissions('invoice.edit')
  @ApiOperation({ summary: 'Draft an invoice with lines of your own (a service call, an add-on)' })
  @ApiCreatedResponse({ type: InvoiceDto })
  create(
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Body() body: CreateInvoiceDto,
  ): Promise<InvoiceDto> {
    return this.invoices.create(projectId, body);
  }

  @Get('projects/:projectId/invoices')
  @RequirePermissions('invoice.read')
  @ApiOperation({ summary: "A project's invoices, oldest first" })
  @ApiOkResponse({ type: [InvoiceDto] })
  listForProject(
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
  ): Promise<InvoiceDto[]> {
    return this.invoices.listForProject(projectId);
  }

  @Get('invoices')
  @RequirePermissions('invoice.read')
  @ApiOperation({
    summary: "The company's invoices, newest first (filter by status for receivables)",
  })
  @ApiOkResponse({ type: InvoicePageDto })
  list(@Query() query: InvoiceQueryDto): Promise<InvoicePageDto> {
    return this.invoices.list(query);
  }

  @Get('invoices/:invoiceId')
  @RequirePermissions('invoice.read')
  @ApiOkResponse({ type: InvoiceDto })
  get(@Param('invoiceId', new ParseUUIDPipe()) invoiceId: string): Promise<InvoiceDto> {
    return this.invoices.get(invoiceId);
  }

  @Patch('invoices/:invoiceId')
  @RequirePermissions('invoice.edit')
  @ApiOperation({ summary: 'Change a draft' })
  @ApiOkResponse({ type: InvoiceDto })
  @ApiConflictResponse({ description: 'invoice_not_draft, version_conflict' })
  update(
    @Param('invoiceId', new ParseUUIDPipe()) invoiceId: string,
    @Body() body: UpdateInvoiceDto,
  ): Promise<InvoiceDto> {
    return this.invoices.update(invoiceId, body);
  }

  @Delete('invoices/:invoiceId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions('invoice.edit')
  @ApiOperation({ summary: 'Delete a draft' })
  @ApiNoContentResponse()
  @ApiConflictResponse({ description: 'invoice_not_draft' })
  async remove(@Param('invoiceId', new ParseUUIDPipe()) invoiceId: string): Promise<void> {
    await this.invoices.remove(invoiceId);
  }

  @Post('invoices/:invoiceId/issue')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('invoice.edit')
  @ApiOperation({ summary: 'Number and freeze a draft, and make its PDF' })
  @ApiOkResponse({ type: InvoiceDto })
  @ApiUnprocessableEntityResponse({ description: 'invoice_total_zero' })
  issue(@Param('invoiceId', new ParseUUIDPipe()) invoiceId: string): Promise<InvoiceDto> {
    return this.invoices.issue(invoiceId);
  }

  @Post('invoices/:invoiceId/send')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('invoice.send')
  @ApiOperation({
    summary: 'Send the invoice to the client as a secure link where they can pay',
    description:
      'Issues a draft first. Channel link only returns the link (a QR code, a text from your phone).',
  })
  @ApiOkResponse({ type: InvoiceSentDto })
  @ApiConflictResponse({ description: 'invoice_not_sendable' })
  send(
    @Param('invoiceId', new ParseUUIDPipe()) invoiceId: string,
    @Body() body: SendDocumentDto,
  ): Promise<InvoiceSentDto> {
    return this.invoices.send(invoiceId, body);
  }

  @Get('invoices/:invoiceId/links')
  @RequirePermissions('invoice.read')
  @ApiOperation({ summary: 'Links sent for this invoice and whether the client opened them' })
  @ApiOkResponse({ type: [ClientLinkDto] })
  links(@Param('invoiceId', new ParseUUIDPipe()) invoiceId: string): Promise<ClientLinkDto[]> {
    return this.invoices.listLinks(invoiceId);
  }

  @Post('invoices/:invoiceId/void')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('payment.record')
  @ApiOperation({ summary: 'Cancel an issued invoice with no payments; its links stop working' })
  @ApiOkResponse({ type: InvoiceDto })
  @ApiConflictResponse({ description: 'invoice_not_issued, invoice_has_payments' })
  void(
    @Param('invoiceId', new ParseUUIDPipe()) invoiceId: string,
    @Body() body: VoidInvoiceDto,
  ): Promise<InvoiceDto> {
    return this.invoices.void(invoiceId, body);
  }

  @Post('invoices/:invoiceId/payments')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('payment.record')
  @ApiOperation({ summary: 'Record a check, cash or other payment received by the office' })
  @ApiOkResponse({ type: InvoiceDto })
  @ApiConflictResponse({ description: 'invoice_not_open' })
  @ApiUnprocessableEntityResponse({ description: 'payment_exceeds_balance, received_in_future' })
  recordPayment(
    @Param('invoiceId', new ParseUUIDPipe()) invoiceId: string,
    @Body() body: RecordPaymentDto,
  ): Promise<InvoiceDto> {
    return this.invoices.recordPayment(invoiceId, body);
  }
}

/** The company's own Stripe account for taking client payments (Stripe Connect). */
@ApiTags('payments')
@Controller({ path: 'payments/account', version: '1' })
export class PaymentAccountController {
  constructor(private readonly accounts: PaymentAccountsService) {}

  @Get()
  @RequirePermissions('company.read')
  @ApiOperation({ summary: 'Whether clients can pay online, and what Stripe still needs' })
  @ApiOkResponse({ type: PaymentAccountDto })
  get(): Promise<PaymentAccountDto> {
    return this.accounts.get();
  }

  @Post('onboarding')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('company.billing.manage')
  @ApiOperation({
    summary: "Stripe's setup page for the company's payment account (identity, bank account)",
    description:
      'Makes the account on first use. The link works once and expires in minutes; ask again to continue.',
  })
  @ApiOkResponse({ type: StripeRedirectDto })
  @ApiServiceUnavailableResponse({ description: 'payments_not_configured' })
  startOnboarding(): Promise<StripeRedirectDto> {
    return this.accounts.startOnboarding();
  }
}
