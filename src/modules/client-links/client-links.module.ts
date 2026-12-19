import { Module } from '@nestjs/common';

import { AuditModule } from '../audit/audit.module.js';
import { CompaniesModule } from '../companies/companies.module.js';
import { CustomersModule } from '../customers/customers.module.js';
import { DocumentsModule } from '../documents/documents.module.js';
import { JobsModule } from '../jobs/jobs.module.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { ClientLinksController } from './client-links.controller.js';
import { ClientLinksService } from './client-links.service.js';
import { PublicLinksController } from './public-links.controller.js';

/** Secure links for homeowners, and sending documents to them by email or text. */
@Module({
  imports: [
    AuditModule,
    JobsModule,
    CompaniesModule,
    CustomersModule,
    DocumentsModule,
    NotificationsModule,
  ],
  controllers: [ClientLinksController, PublicLinksController],
  providers: [ClientLinksService],
  exports: [ClientLinksService],
})
export class ClientLinksModule {}
