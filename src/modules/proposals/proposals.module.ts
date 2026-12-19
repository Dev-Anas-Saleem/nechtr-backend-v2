import { Module } from '@nestjs/common';

import { AuditModule } from '../audit/audit.module.js';
import { BomModule } from '../bom/bom.module.js';
import { ClientLinksModule } from '../client-links/client-links.module.js';
import { CompaniesModule } from '../companies/companies.module.js';
import { CustomersModule } from '../customers/customers.module.js';
import { DocumentsModule } from '../documents/documents.module.js';
import { JobsModule } from '../jobs/jobs.module.js';
import { MediaModule } from '../media/media.module.js';
import { ProjectsModule } from '../projects/projects.module.js';
import { ProposalSendService } from './proposal-send.service.js';
import { ProposalSigningService } from './proposal-signing.service.js';
import { ProposalContentBuilder, ProposalDocument } from './proposal.document.js';
import { ProposalsController } from './proposals.controller.js';
import { ProposalsService } from './proposals.service.js';
import { PublicProposalsController } from './public-proposals.controller.js';
import { SignedProposalDocument } from './signed-proposal.document.js';

/**
 * Proposals with good, better and best options, priced with the company's settings, sent to the
 * client through a secure link, and signed by the client online.
 */
@Module({
  imports: [
    AuditModule,
    JobsModule,
    MediaModule,
    CompaniesModule,
    CustomersModule,
    ProjectsModule,
    BomModule,
    DocumentsModule,
    ClientLinksModule,
  ],
  controllers: [ProposalsController, PublicProposalsController],
  providers: [ProposalsService, ProposalSendService, ProposalSigningService],
  exports: [ProposalsService],
})
export class ProposalsModule {}

/** Proposals, worker side: the proposal and signed copy PDF templates. */
@Module({
  imports: [ProposalsModule, CompaniesModule, MediaModule],
  providers: [ProposalContentBuilder, ProposalDocument, SignedProposalDocument],
})
export class ProposalsWorkerModule {}
