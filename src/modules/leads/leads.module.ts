import { Module } from '@nestjs/common';

import { AuditModule } from '../audit/audit.module.js';
import { CompaniesModule } from '../companies/companies.module.js';
import { CustomersModule } from '../customers/customers.module.js';
import { JobsModule } from '../jobs/jobs.module.js';
import { MediaModule } from '../media/media.module.js';
import { ProjectsModule } from '../projects/projects.module.js';
import { LeadSourcesController } from './lead-sources.controller.js';
import { LeadSourcesService } from './lead-sources.service.js';
import { LeadsController } from './leads.controller.js';
import { LeadsService } from './leads.service.js';
import { PublicLeadFormsController } from './public-lead-forms.controller.js';

/**
 * Leads before they are clients: where they came from (sources and public website forms), the
 * pipeline (new, contacted, booked, converted, lost) and converting one into a client and project.
 */
@Module({
  imports: [AuditModule, CompaniesModule, CustomersModule, JobsModule, MediaModule, ProjectsModule],
  controllers: [LeadsController, LeadSourcesController, PublicLeadFormsController],
  providers: [LeadsService, LeadSourcesService],
  exports: [LeadsService],
})
export class LeadsModule {}
