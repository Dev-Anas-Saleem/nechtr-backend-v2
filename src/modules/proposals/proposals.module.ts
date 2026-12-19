import { Module } from '@nestjs/common';

import { AuditModule } from '../audit/audit.module.js';
import { BomModule } from '../bom/bom.module.js';
import { CompaniesModule } from '../companies/companies.module.js';
import { CustomersModule } from '../customers/customers.module.js';
import { ProjectsModule } from '../projects/projects.module.js';
import { ProposalsController } from './proposals.controller.js';
import { ProposalsService } from './proposals.service.js';

/** Proposals with good, better and best options, priced with the company's settings. */
@Module({
  imports: [AuditModule, CompaniesModule, CustomersModule, ProjectsModule, BomModule],
  controllers: [ProposalsController],
  providers: [ProposalsService],
  exports: [ProposalsService],
})
export class ProposalsModule {}
