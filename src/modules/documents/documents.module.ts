import { Module } from '@nestjs/common';

import { AuditModule } from '../audit/audit.module.js';
import { CompaniesModule } from '../companies/companies.module.js';
import { CustomersModule } from '../customers/customers.module.js';
import { DesignModule } from '../design/design.module.js';
import { JobsModule } from '../jobs/jobs.module.js';
import { MediaModule } from '../media/media.module.js';
import { ProjectsModule } from '../projects/projects.module.js';
import { DocumentContentBuilder } from './document-content.builder.js';
import { DocumentRenderHandler } from './document-render.handler.js';
import { DocumentsController } from './documents.controller.js';
import { DocumentsService } from './documents.service.js';

/** Branded PDFs: API routes to request and read them. */
@Module({
  imports: [AuditModule, JobsModule, MediaModule, ProjectsModule, CustomersModule],
  controllers: [DocumentsController],
  providers: [DocumentsService],
  exports: [DocumentsService],
})
export class DocumentsModule {}

/** Branded PDFs, worker side: the document.render job handler. */
@Module({
  imports: [
    AuditModule,
    JobsModule,
    MediaModule,
    CompaniesModule,
    CustomersModule,
    ProjectsModule,
    DesignModule,
  ],
  providers: [DocumentContentBuilder, DocumentRenderHandler],
})
export class DocumentsWorkerModule {}
