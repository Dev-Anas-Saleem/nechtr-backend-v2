import { Module } from '@nestjs/common';
import { DiscoveryModule } from '@nestjs/core';

import { AuditModule } from '../audit/audit.module.js';
import { CompaniesModule } from '../companies/companies.module.js';
import { CustomersModule } from '../customers/customers.module.js';
import { DesignModule } from '../design/design.module.js';
import { JobsModule } from '../jobs/jobs.module.js';
import { MediaModule } from '../media/media.module.js';
import { ProjectsModule } from '../projects/projects.module.js';
import { DocumentContentBuilder } from './document-content.builder.js';
import { DocumentRenderHandler } from './document-render.handler.js';
import { DocumentTemplateRegistry } from './document-template.js';
import { DocumentsController } from './documents.controller.js';
import { DocumentsService } from './documents.service.js';
import { ProjectSummaryDocument } from './project-summary.document.js';

/** Branded PDFs: API routes to request and read them. */
@Module({
  imports: [AuditModule, JobsModule, MediaModule, ProjectsModule, CustomersModule],
  controllers: [DocumentsController],
  providers: [DocumentsService],
  exports: [DocumentsService],
})
export class DocumentsModule {}

/**
 * Branded PDFs, worker side: the document.render job handler, which hands each kind to its
 * template (`@DocumentTemplateFor`), and the project summary template.
 */
@Module({
  imports: [
    DiscoveryModule,
    AuditModule,
    JobsModule,
    MediaModule,
    CompaniesModule,
    CustomersModule,
    ProjectsModule,
    DesignModule,
  ],
  providers: [
    DocumentContentBuilder,
    DocumentTemplateRegistry,
    DocumentRenderHandler,
    ProjectSummaryDocument,
  ],
})
export class DocumentsWorkerModule {}
