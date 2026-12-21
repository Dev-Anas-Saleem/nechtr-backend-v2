import { Module } from '@nestjs/common';

import { AuditModule } from '../audit/audit.module.js';
import { CatalogModule } from '../catalog/catalog.module.js';
import { CompaniesModule } from '../companies/companies.module.js';
import { JobsModule } from '../jobs/jobs.module.js';
import { MediaModule } from '../media/media.module.js';
import { OrdersModule } from '../orders/orders.module.js';
import { PlanModule } from '../plan/plan.module.js';
import { ProjectsModule } from '../projects/projects.module.js';
import { SchedulingModule } from '../scheduling/scheduling.module.js';
import { ChecklistTemplatesService } from './checklist-templates.service.js';
import { ChecklistTemplatesController, InstallJobsController } from './install-jobs.controller.js';
import { InstallJobsService } from './install-jobs.service.js';

/**
 * Install jobs: crew, install days on the team calendar, checklists from company templates,
 * before and after photos, materials used and as-built changes written into the lighting plan.
 */
@Module({
  imports: [
    AuditModule,
    JobsModule,
    CatalogModule,
    CompaniesModule,
    ProjectsModule,
    MediaModule,
    PlanModule,
    SchedulingModule,
    OrdersModule,
  ],
  controllers: [InstallJobsController, ChecklistTemplatesController],
  providers: [InstallJobsService, ChecklistTemplatesService],
  exports: [InstallJobsService],
})
export class InstallsModule {}
