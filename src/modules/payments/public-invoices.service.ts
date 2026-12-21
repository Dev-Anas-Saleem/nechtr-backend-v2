import { HttpStatus, Inject, Injectable } from '@nestjs/common';

import { AppError } from '../../common/errors/app-error.js';
import { APP_ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.js';
import { DatabaseService, type Tx } from '../../database/database.service.js';
import type { StripeRedirectDto } from '../billing/billing.dto.js';
import type { PublicCompanyDto } from '../client-links/client-links.dto.js';
import { ClientLinksService, type ClientLinkRow } from '../client-links/client-links.service.js';
import { CompaniesService } from '../companies/companies.service.js';
import { CompanySettingsService } from '../companies/company-settings.service.js';
import { DocumentsService } from '../documents/documents.service.js';
import { StripeGateway } from '../stripe/stripe.gateway.js';
import { invoiceViewStatus, platformFeeCents } from './invoice-math.js';
import { InvoicesService, type InvoiceRow } from './invoices.service.js';
import { PaymentAccountsService } from './payment-accounts.service.js';
import type { PublicInvoiceDto } from './payments.dto.js';

/**
 * The homeowner's side of an invoice, through the link it was sent with: see it, and pay what
 * is owed by card or bank through Stripe Checkout on the contractor's own Stripe account.
 */
@Injectable()
export class PublicInvoicesService {
  constructor(
    private readonly db: DatabaseService,
    private readonly invoices: InvoicesService,
    private readonly accounts: PaymentAccountsService,
    private readonly companies: CompaniesService,
    private readonly settings: CompanySettingsService,
    private readonly documents: DocumentsService,
    private readonly links: ClientLinksService,
    private readonly stripe: StripeGateway,
    @Inject(APP_ENV) private readonly env: Env,
  ) {}

  async view(token: string): Promise<PublicInvoiceDto> {
    const link = await this.resolve(token);
    const company = await this.publicCompany();

    return this.db.tenant(async (tx) => {
      const invoice = await this.invoices.requireInTx(tx, link.invoiceId!);
      const client = await this.invoices.clientOf(tx, invoice);

      await this.links.recordViewInTx(tx, link, {
        title: `Invoice ${invoice.number}: ${invoice.title}`,
        customerName: client?.name ?? null,
      });

      return this.toDto(tx, invoice, company, client?.name ?? null);
    });
  }

  /**
   * A Stripe Checkout page for everything still owed. Asking again the same day returns the same
   * page (Stripe idempotency), so a double tap never makes two payments.
   */
  async checkout(token: string): Promise<StripeRedirectDto> {
    const link = await this.resolve(token);
    const { invoice, account, client } = await this.db.tenant(async (tx) => {
      const row = await this.invoices.requireInTx(tx, link.invoiceId!);

      return {
        invoice: row,
        account: await this.accounts.findInTx(tx),
        client: await this.invoices.clientOf(tx, row),
      };
    });

    if (invoice.status !== 'open') {
      throw AppError.conflict(
        invoice.status === 'paid' ? 'invoice_already_paid' : 'invoice_not_payable',
        invoice.status === 'paid'
          ? 'This invoice is already paid. Thank you!'
          : 'This invoice can no longer be paid',
      );
    }

    if (!invoice.allowOnlinePayment || !account?.chargesEnabled) {
      throw AppError.conflict(
        'online_payment_unavailable',
        'This invoice cannot be paid online. Please contact the company to pay.',
      );
    }

    const balance = invoice.totalCents - invoice.amountPaidCents;
    const company = await this.companies.getCurrent();
    const fee = platformFeeCents(balance, this.env.PAYMENTS_PLATFORM_FEE_BPS);
    const back = this.links.urlOf(link.id);
    const session = await this.stripe.createPaymentCheckout(
      {
        accountId: account.stripeAccountId,
        amountCents: balance,
        currency: invoice.currency,
        description: `${company.name}: invoice ${invoice.number}`,
        applicationFeeCents: fee,
        customerEmail: client?.email ?? null,
        successUrl: `${back}?paid=1`,
        cancelUrl: back,
        metadata: {
          companyId: invoice.companyId,
          invoiceId: invoice.id,
          invoiceNumber: String(invoice.number),
          linkId: link.id,
          platformFeeCents: String(fee),
        },
      },
      `nechtr-invoice-${invoice.id}-${invoice.amountPaidCents}-${new Date().toISOString().slice(0, 10)}`,
    );

    return { url: session.url, sessionId: session.id };
  }

  private async resolve(token: string): Promise<ClientLinkRow> {
    const link = await this.links.resolve(token);

    if (link.purpose !== 'invoice' || !link.invoiceId) {
      throw AppError.notFound('invoice');
    }

    return link;
  }

  private async toDto(
    tx: Tx,
    invoice: InvoiceRow,
    company: PublicCompanyDto,
    clientName: string | null,
  ): Promise<PublicInvoiceDto> {
    if (invoice.status === 'draft' || !invoice.number || !invoice.issuedAt) {
      throw new AppError(HttpStatus.GONE, 'link_target_gone', 'What this link showed is gone');
    }

    const account = await this.accounts.findInTx(tx);
    const document = invoice.documentId
      ? await this.documents.requireInTx(tx, invoice.documentId).catch(() => null)
      : null;
    const ready = document && (await this.documents.statusInTx(tx, document)) === 'ready';

    return {
      company,
      clientName,
      number: invoice.number,
      title: invoice.title,
      kind: invoice.kind,
      status: invoiceViewStatus(invoice),
      currency: invoice.currency,
      lines: invoice.lines,
      subtotalCents: invoice.subtotalCents,
      taxCents: invoice.taxCents,
      totalCents: invoice.totalCents,
      amountPaidCents: invoice.amountPaidCents,
      balanceCents: invoice.status === 'void' ? 0 : invoice.totalCents - invoice.amountPaidCents,
      notes: invoice.notes,
      dueOn: invoice.dueOn,
      issuedAt: invoice.issuedAt,
      paidAt: invoice.paidAt,
      canPayOnline:
        invoice.status === 'open' &&
        invoice.allowOnlinePayment &&
        (account?.chargesEnabled ?? false),
      documentUrl: ready ? await this.documents.downloadUrl(document) : null,
    };
  }

  private async publicCompany(): Promise<PublicCompanyDto> {
    const company = await this.companies.getCurrent();
    const settings = await this.settings.get();

    return {
      name: company.name,
      logoUrl: settings.logoUrl,
      contactEmail: settings.contactEmail,
      contactPhone: settings.contactPhone,
      website: settings.website,
    };
  }
}
