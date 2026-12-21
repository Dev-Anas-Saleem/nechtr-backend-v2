import { Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';

import { serviceAgreements, serviceVisits, warrantyClaims } from '../../database/schema/index.js';
import { CompaniesService } from '../companies/companies.service.js';
import { CompanySettingsService } from '../companies/company-settings.service.js';
import { CustomersService } from '../customers/customers.service.js';
import {
  DocumentTemplateFor,
  type DocumentTemplate,
  type RenderedPdf,
} from '../documents/document-template.js';
import type { DocumentRow } from '../documents/documents.service.js';
import { parseHexColor } from '../documents/pdf-writer.js';
import { PermanentJobError, type JobContext } from '../jobs/job-handler.js';
import { ObjectStorage } from '../media/object-storage.js';
import { ProjectsService } from '../projects/projects.service.js';
import { renderServiceReport } from './service-report.template.js';
import { ServiceVisitsService } from './service-visits.service.js';

/** The visit report, made when a service visit is completed. */
@Injectable()
@DocumentTemplateFor('service_report')
export class ServiceReportDocument implements DocumentTemplate {
  constructor(
    private readonly visits: ServiceVisitsService,
    private readonly projects: ProjectsService,
    private readonly customers: CustomersService,
    private readonly companies: CompaniesService,
    private readonly settings: CompanySettingsService,
    private readonly storage: ObjectStorage,
  ) {}

  async render(ctx: JobContext, document: DocumentRow): Promise<RenderedPdf> {
    const content = await ctx.tenant(async (tx) => {
      const [visit] = await tx
        .select()
        .from(serviceVisits)
        .where(eq(serviceVisits.documentId, document.id));

      if (!visit || visit.status !== 'completed') {
        throw new PermanentJobError(
          'service_visit_not_found',
          `No completed service visit has document ${document.id}`,
        );
      }

      const project = await this.projects.requireInTx(tx, visit.projectId);
      const client = (await this.customers.clientSummaries(tx, [visit.propertyId])).get(
        visit.propertyId,
      );
      const [agreement] = visit.agreementId
        ? await tx
            .select()
            .from(serviceAgreements)
            .where(eq(serviceAgreements.id, visit.agreementId))
        : [];
      const items = await this.visits.itemDtosInTx(tx, visit.id);
      const claims = await tx
        .select()
        .from(warrantyClaims)
        .where(eq(warrantyClaims.visitId, visit.id));
      const names = new Map(
        items
          .filter((item) => item.assetId)
          .map((item) => [item.assetId!, describe(item.assetName, item.assetLabel)]),
      );
      const company = await this.companies.getCurrent();
      const settings = await this.settings.getInTx(tx);
      const logo = settings.logoStorageKey ? await this.storage.get(settings.logoStorageKey) : null;
      const date = (at: Date) =>
        new Intl.DateTimeFormat('en-US', { dateStyle: 'long', timeZone: settings.timezone }).format(
          at,
        );

      return {
        title: document.title,
        projectName: project.name,
        visitedOn: date(visit.completedAt!),
        kind: visit.kind,
        company: {
          name: company.name,
          contactPhone: settings.contactPhone,
          contactEmail: settings.contactEmail,
          accent: parseHexColor(company.branding.primaryColor),
          logo: logo ? { bytes: logo.body, contentType: logo.contentType } : undefined,
        },
        client: client ? { name: client.name, address: client.formattedAddress } : null,
        planName: agreement?.status === 'active' ? agreement.planName : null,
        nextVisitDueOn:
          agreement?.status === 'active' && agreement.nextVisitDueOn
            ? calendarDate(agreement.nextVisitDueOn)
            : null,
        summary: visit.summary,
        checklist: visit.checklist,
        work: items.map((item) => ({
          asset: item.assetId ? describe(item.assetName, item.assetLabel) : null,
          action: item.action,
          notes: item.notes,
        })),
        claims: claims.map((claim) => ({
          asset: names.get(claim.assetId) ?? 'Fixture',
          issue: claim.issue,
          inWarranty: claim.inWarranty,
        })),
      };
    });

    return renderServiceReport(content);
  }
}

/** A YYYY-MM-DD date as words ("December 21, 2027"); it is already the company's date. */
function calendarDate(date: string): string {
  return new Intl.DateTimeFormat('en-US', { dateStyle: 'long', timeZone: 'UTC' }).format(
    new Date(`${date}T00:00:00Z`),
  );
}

function describe(name: string | null, label: string | null): string {
  return [name ?? 'Fixture', label ? `(${label})` : null].filter(Boolean).join(' ');
}
