import { Module } from '@nestjs/common';

import { AuditModule } from '../audit/audit.module.js';
import { CatalogModule } from '../catalog/catalog.module.js';
import { ClientLinksModule } from '../client-links/client-links.module.js';
import { CompaniesModule } from '../companies/companies.module.js';
import { CustomersModule } from '../customers/customers.module.js';
import { DocumentsModule } from '../documents/documents.module.js';
import { InstallsModule } from '../installs/installs.module.js';
import { JobsModule } from '../jobs/jobs.module.js';
import { MediaModule } from '../media/media.module.js';
import { PlanModule, PlanWorkerModule } from '../plan/plan.module.js';
import { ProjectsModule } from '../projects/projects.module.js';
import { SchedulingModule } from '../scheduling/scheduling.module.js';
import { HandoverPackDelivery } from './handover-pack-delivery.subscriber.js';
import { HandoverPackDocument } from './handover-pack.document.js';
import { HandoversController } from './handovers.controller.js';
import { HandoversService } from './handovers.service.js';

/**
 * The night walkthrough and handover: aiming log, punch list, the client's sign-off and the
 * handover pack.
 */
@Module({
  imports: [
    AuditModule,
    JobsModule,
    CatalogModule,
    CompaniesModule,
    ProjectsModule,
    DocumentsModule,
    InstallsModule,
    PlanModule,
    SchedulingModule,
  ],
  controllers: [HandoversController],
  providers: [HandoversService],
  exports: [HandoversService],
})
export class HandoversModule {}

/** Handovers, worker side: the handover pack PDF, and sending it to the client when ready. */
@Module({
  imports: [
    HandoversModule,
    InstallsModule,
    ProjectsModule,
    CustomersModule,
    MediaModule,
    CompaniesModule,
    ClientLinksModule,
    AuditModule,
    PlanWorkerModule,
  ],
  providers: [HandoverPackDocument, HandoverPackDelivery],
})
export class HandoversWorkerModule {}
