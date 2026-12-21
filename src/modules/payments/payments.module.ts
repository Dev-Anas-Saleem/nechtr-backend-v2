import { Module } from '@nestjs/common';

import { AuditModule } from '../audit/audit.module.js';
import { ClientLinksModule } from '../client-links/client-links.module.js';
import { CompaniesModule } from '../companies/companies.module.js';
import { CustomersModule } from '../customers/customers.module.js';
import { DocumentsModule } from '../documents/documents.module.js';
import { JobsModule } from '../jobs/jobs.module.js';
import { MediaModule } from '../media/media.module.js';
import { ProjectsModule } from '../projects/projects.module.js';
import { ProposalsModule } from '../proposals/proposals.module.js';
import { StripeModule } from '../stripe/stripe.module.js';
import { FinalInvoiceDrafter } from './final-invoice.subscriber.js';
import { InvoiceDocument } from './invoice.document.js';
import { InvoicesController, PaymentAccountController } from './invoices.controller.js';
import { InvoicesService } from './invoices.service.js';
import { PaymentAccountsService } from './payment-accounts.service.js';
import { PublicInvoicesController } from './public-invoices.controller.js';
import { PublicInvoicesService } from './public-invoices.service.js';

/**
 * Getting paid by clients: invoices (deposit and balance of a signed proposal, or by hand), the
 * company's Stripe account (Connect), online payment through the client link, and payments
 * recorded by the office.
 */
@Module({
  imports: [
    AuditModule,
    JobsModule,
    CompaniesModule,
    CustomersModule,
    ProjectsModule,
    ProposalsModule,
    DocumentsModule,
    ClientLinksModule,
    StripeModule,
  ],
  controllers: [InvoicesController, PaymentAccountController, PublicInvoicesController],
  providers: [InvoicesService, PaymentAccountsService, PublicInvoicesService],
  exports: [InvoicesService, PaymentAccountsService],
})
export class PaymentsModule {}

/** Payments, worker side: the invoice PDF template, and the final invoice after the handover. */
@Module({
  imports: [PaymentsModule, CompaniesModule, MediaModule],
  providers: [InvoiceDocument, FinalInvoiceDrafter],
})
export class PaymentsWorkerModule {}
