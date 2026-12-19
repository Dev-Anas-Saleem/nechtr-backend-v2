import { Injectable } from '@nestjs/common';

import type { Tx } from '../../database/database.service.js';
import { CompaniesService } from '../companies/companies.service.js';
import { CompanySettingsService } from '../companies/company-settings.service.js';
import { CustomersService } from '../customers/customers.service.js';
import { PlacementsService } from '../design/placements.service.js';
import { ObjectStorage } from '../media/object-storage.js';
import { ProjectsService } from '../projects/projects.service.js';
import { ScenesService } from '../projects/scenes.service.js';
import { parseHexColor } from './pdf-writer.js';
import type { ProjectSummaryContent } from './project-summary.template.js';

/**
 * Gathers what a template shows from the modules that own it, through their services. Runs in
 * the worker, inside the job's company.
 */
@Injectable()
export class DocumentContentBuilder {
  constructor(
    private readonly companies: CompaniesService,
    private readonly settings: CompanySettingsService,
    private readonly customers: CustomersService,
    private readonly projects: ProjectsService,
    private readonly scenes: ScenesService,
    private readonly placements: PlacementsService,
    private readonly storage: ObjectStorage,
  ) {}

  async projectSummary(
    tx: Tx,
    input: { projectId: string; title: string; at: Date },
  ): Promise<ProjectSummaryContent> {
    const company = await this.companies.getCurrent();
    const settings = await this.settings.getInTx(tx);
    const project = await this.projects.requireInTx(tx, input.projectId);
    const client = project.propertyId
      ? (await this.customers.clientSummaries(tx, [project.propertyId])).get(project.propertyId)
      : undefined;
    const scenes = await this.scenes.listInTx(tx, project.id);
    const designs = await Promise.all(
      scenes.map((scene) => this.placements.listInTx(tx, scene.id)),
    );
    const logo = settings.logoStorageKey ? await this.storage.get(settings.logoStorageKey) : null;

    return {
      title: input.title,
      preparedOn: new Intl.DateTimeFormat('en-US', {
        dateStyle: 'long',
        timeZone: settings.timezone,
      }).format(input.at),
      company: {
        name: company.name,
        contactEmail: settings.contactEmail,
        contactPhone: settings.contactPhone,
        website: settings.website,
        address: settings.address,
        accent: parseHexColor(company.branding.primaryColor),
        logo: logo ? { bytes: logo.body, contentType: logo.contentType } : undefined,
      },
      client: client
        ? {
            name: client.name,
            email: client.email,
            phone: client.phone,
            address: client.formattedAddress,
          }
        : null,
      project: { name: project.name, stage: project.stage, notes: project.notes },
      scenes: scenes.map((scene, index) => ({
        name: scene.name,
        notes: scene.notes,
        fixtures: designs[index]!.map((placement) => ({
          label: placement.label,
          name: placement.fixture.name,
          brand: placement.fixture.brandName,
          model: placement.fixture.model,
        })),
      })),
      warrantyTerms: settings.warrantyTerms,
    };
  }
}
