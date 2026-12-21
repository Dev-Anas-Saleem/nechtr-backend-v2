import { Module } from '@nestjs/common';

import { AuditModule } from '../audit/audit.module.js';
import { CatalogModule } from '../catalog/catalog.module.js';
import { ClientLinksModule } from '../client-links/client-links.module.js';
import { CompaniesModule } from '../companies/companies.module.js';
import { CustomersModule } from '../customers/customers.module.js';
import { DocumentsModule } from '../documents/documents.module.js';
import { HandoversModule } from '../handovers/handovers.module.js';
import { InstallsModule } from '../installs/installs.module.js';
import { JobsModule } from '../jobs/jobs.module.js';
import { MediaModule } from '../media/media.module.js';
import { PaymentsModule } from '../payments/payments.module.js';
import { PlanModule } from '../plan/plan.module.js';
import { ProjectsModule } from '../projects/projects.module.js';
import { SchedulingModule } from '../scheduling/scheduling.module.js';
import { SiteModule } from '../site/site.module.js';
import { AssetRegisterBuilder } from './asset-register.subscriber.js';
import { AssetsController } from './assets.controller.js';
import { AssetsService } from './assets.service.js';
import { CareReminderScanner, CareRemindHandler } from './care-reminders.js';
import { ServiceAgreementsService } from './service-agreements.service.js';
import { ServicePlansService } from './service-plans.service.js';
import { ServiceReportDelivery } from './service-report-delivery.subscriber.js';
import { ServiceReportDocument } from './service-report.document.js';
import { ServiceVisitsService } from './service-visits.service.js';
import { ServiceController } from './service.controller.js';
import { WarrantyClaimsService } from './warranty-claims.service.js';

/**
 * Keeping the client after the job (roadmap phase 8): the installed asset register and
 * warranties, warranty claims, service plans and agreements, and service visits.
 */
@Module({
  imports: [
    AuditModule,
    JobsModule,
    CatalogModule,
    CompaniesModule,
    CustomersModule,
    ProjectsModule,
    DocumentsModule,
    HandoversModule,
    InstallsModule,
    PaymentsModule,
    PlanModule,
    SchedulingModule,
    SiteModule,
  ],
  controllers: [AssetsController, ServiceController],
  providers: [
    AssetsService,
    WarrantyClaimsService,
    ServicePlansService,
    ServiceAgreementsService,
    ServiceVisitsService,
  ],
  exports: [AssetsService, ServiceAgreementsService, ServiceVisitsService],
})
export class CareModule {}

/**
 * Client care, worker side: the asset register at sign-off, the reminder scan and its jobs, the
 * visit report PDF and sending it to the client.
 */
@Module({
  imports: [
    CareModule,
    CustomersModule,
    CompaniesModule,
    ProjectsModule,
    MediaModule,
    ClientLinksModule,
    AuditModule,
    JobsModule,
  ],
  providers: [
    AssetRegisterBuilder,
    CareReminderScanner,
    CareRemindHandler,
    ServiceReportDocument,
    ServiceReportDelivery,
  ],
})
export class CareWorkerModule {}
