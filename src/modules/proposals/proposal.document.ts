import { Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';

import type { Tx } from '../../database/database.service.js';
import { proposals } from '../../database/schema/index.js';
import { CompaniesService } from '../companies/companies.service.js';
import { CompanySettingsService } from '../companies/company-settings.service.js';
import {
  DocumentTemplateFor,
  type DocumentTemplate,
  type RenderedPdf,
} from '../documents/document-template.js';
import type { DocumentRow } from '../documents/documents.service.js';
import { parseHexColor } from '../documents/pdf-writer.js';
import { PermanentJobError, type JobContext } from '../jobs/job-handler.js';
import { ObjectStorage } from '../media/object-storage.js';
import { renderProposal, type ProposalContent } from './proposal.template.js';
import { ProposalsService } from './proposals.service.js';

/** Gathers what the proposal PDF (and the signed copy's certificate) shows. */
@Injectable()
export class ProposalContentBuilder {
  constructor(
    private readonly proposals: ProposalsService,
    private readonly companies: CompaniesService,
    private readonly settings: CompanySettingsService,
    private readonly storage: ObjectStorage,
  ) {}

  async build(tx: Tx, documentId: string): Promise<ProposalContent> {
    const [row] = await tx.select().from(proposals).where(eq(proposals.documentId, documentId));

    if (!row?.sentAt || !row.validUntil) {
      throw new PermanentJobError(
        'proposal_not_found',
        `No sent proposal has document ${documentId}`,
      );
    }

    const proposal = await this.proposals.toDtoInTx(tx, row);
    const company = await this.companies.getCurrent();
    const settings = await this.settings.getInTx(tx);
    const logo = settings.logoStorageKey ? await this.storage.get(settings.logoStorageKey) : null;
    const date = (at: Date) =>
      new Intl.DateTimeFormat('en-US', { dateStyle: 'long', timeZone: settings.timezone }).format(
        at,
      );

    return {
      title: proposal.title,
      number: proposal.number,
      currency: proposal.currency,
      preparedOn: date(row.sentAt),
      validUntil: date(row.validUntil),
      intro: proposal.intro,
      terms: proposal.terms,
      warrantyTerms: settings.warrantyTerms,
      company: {
        name: company.name,
        contactEmail: settings.contactEmail,
        contactPhone: settings.contactPhone,
        website: settings.website,
        address: settings.address,
        accent: parseHexColor(company.branding.primaryColor),
        logo: logo ? { bytes: logo.body, contentType: logo.contentType } : undefined,
      },
      client: proposal.client
        ? {
            name: proposal.client.name,
            address: proposal.client.formattedAddress,
            email: proposal.client.email,
            phone: proposal.client.phone,
          }
        : null,
      options: proposal.options.map((option) => ({
        name: option.name,
        description: option.description,
        recommended: option.recommended,
        items: option.items,
        price: option.price,
      })),
    };
  }
}

/** The PDF of a sent proposal, from its frozen options. */
@Injectable()
@DocumentTemplateFor('proposal')
export class ProposalDocument implements DocumentTemplate {
  constructor(private readonly content: ProposalContentBuilder) {}

  async render(ctx: JobContext, document: DocumentRow): Promise<RenderedPdf> {
    return renderProposal(await ctx.tenant((tx) => this.content.build(tx, document.id)));
  }
}
