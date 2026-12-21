import { Module } from '@nestjs/common';

import { AuditModule } from '../audit/audit.module.js';
import { CatalogModule } from '../catalog/catalog.module.js';
import { CompaniesModule } from '../companies/companies.module.js';
import { CustomersModule } from '../customers/customers.module.js';
import { DocumentsModule } from '../documents/documents.module.js';
import { MediaModule } from '../media/media.module.js';
import { ProjectsModule } from '../projects/projects.module.js';
import { SiteModule } from '../site/site.module.js';
import { LightingPlanContentBuilder, LightingPlanDocument } from './lighting-plan.document.js';
import { LightingPlansController } from './lighting-plans.controller.js';
import { LightingPlansService } from './lighting-plans.service.js';
import { PlanItemsController } from './plan-items.controller.js';
import { PlanItemsService } from './plan-items.service.js';

/**
 * The top-down lighting plan: zones, transformers, fixtures and wire runs drawn over the
 * property, measured, and sent to the site survey's voltage-drop check.
 */
@Module({
  imports: [
    AuditModule,
    CatalogModule,
    CustomersModule,
    DocumentsModule,
    MediaModule,
    ProjectsModule,
    SiteModule,
  ],
  controllers: [LightingPlansController, PlanItemsController],
  providers: [LightingPlansService, PlanItemsService],
  exports: [LightingPlansService, PlanItemsService],
})
export class PlanModule {}

/** The lighting plan, worker side: the installer plan PDF template. */
@Module({
  imports: [PlanModule, SiteModule, CompaniesModule, CustomersModule, MediaModule, ProjectsModule],
  providers: [LightingPlanContentBuilder, LightingPlanDocument],
  exports: [LightingPlanContentBuilder],
})
export class PlanWorkerModule {}
