import { Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';

import { invoices } from '../../database/schema/index.js';
import { CompaniesService } from '../companies/companies.service.js';
import { CompanySettingsService } from '../companies/company-settings.service.js';
import {
  DocumentTemplateFor,
  type DocumentTemplate,
  type RenderedPdf,
} from '../documents/document-template.js';
import type { DocumentRow } from '../documents/documents.service.js';
import { parseHexColor } from '../documents/pdf-writer.js';
import { PermanentJobError, type JobContext } from '../jobs/job-handler.js';
import { ObjectStorage } from '../media/object-storage.js';
import { renderInvoice } from './invoice.template.js';
import { InvoicesService } from './invoices.service.js';
import { PaymentAccountsService } from './payment-accounts.service.js';

/** The PDF of an issued invoice. */
@Injectable()
@DocumentTemplateFor('invoice')
export class InvoiceDocument implements DocumentTemplate {
  constructor(
    private readonly invoices: InvoicesService,
    private readonly accounts: PaymentAccountsService,
    private readonly companies: CompaniesService,
    private readonly settings: CompanySettingsService,
    private readonly storage: ObjectStorage,
  ) {}

  async render(ctx: JobContext, document: DocumentRow): Promise<RenderedPdf> {
    const content = await ctx.tenant(async (tx) => {
      const [invoice] = await tx
        .select()
        .from(invoices)
        .where(eq(invoices.documentId, document.id));

      if (!invoice?.number || !invoice.issuedAt) {
        throw new PermanentJobError(
          'invoice_not_found',
          `No issued invoice has document ${document.id}`,
        );
      }

      const company = await this.companies.getCurrent();
      const settings = await this.settings.getInTx(tx);
      const client = await this.invoices.clientOf(tx, invoice);
      const account = await this.accounts.findInTx(tx);
      const logo = settings.logoStorageKey ? await this.storage.get(settings.logoStorageKey) : null;
      const date = (at: Date) =>
        new Intl.DateTimeFormat('en-US', { dateStyle: 'long', timeZone: settings.timezone }).format(
          at,
        );

      return {
        number: invoice.number,
        title: invoice.title,
        currency: invoice.currency,
        issuedOn: date(invoice.issuedAt),
        dueOn: invoice.dueOn ? date(new Date(`${invoice.dueOn}T12:00:00Z`)) : null,
        notes: invoice.notes,
        company: {
          name: company.name,
          contactEmail: settings.contactEmail,
          contactPhone: settings.contactPhone,
          website: settings.website,
          address: settings.address,
          accent: parseHexColor(company.branding.primaryColor),
          logo: logo ? { bytes: logo.body, contentType: logo.contentType } : undefined,
        },
        client: client
          ? { name: client.name, address: client.formattedAddress, email: client.email }
          : null,
        lines: invoice.lines,
        subtotalCents: invoice.subtotalCents,
        taxRatePercent: invoice.taxRatePercent,
        taxCents: invoice.taxCents,
        totalCents: invoice.totalCents,
        paidCents: invoice.amountPaidCents,
        canPayOnline: invoice.allowOnlinePayment && (account?.chargesEnabled ?? false),
      };
    });

    return renderInvoice(content);
  }
}
