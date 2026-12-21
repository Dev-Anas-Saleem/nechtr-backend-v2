import { Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';

import { handovers } from '../../database/schema/index.js';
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
import { InstallJobsService } from '../installs/install-jobs.service.js';
import { PermanentJobError, type JobContext } from '../jobs/job-handler.js';
import { MediaService } from '../media/media.service.js';
import { ObjectStorage } from '../media/object-storage.js';
import { LightingPlanContentBuilder } from '../plan/lighting-plan.document.js';
import { renderLightingPlan } from '../plan/lighting-plan.template.js';
import { ProjectsService } from '../projects/projects.service.js';
import {
  DEFAULT_CARE_GUIDE,
  renderHandoverPack,
  type HandoverPackContent,
} from './handover-pack.template.js';
import { HandoversService } from './handovers.service.js';

/** At most this many photos go in the pack: the after and night shots, newest last. */
const MAX_PHOTOS = 8;

/** The handover pack, made when the client signs off the walkthrough. */
@Injectable()
@DocumentTemplateFor('handover_pack')
export class HandoverPackDocument implements DocumentTemplate {
  constructor(
    private readonly handovers: HandoversService,
    private readonly installs: InstallJobsService,
    private readonly projects: ProjectsService,
    private readonly customers: CustomersService,
    private readonly media: MediaService,
    private readonly companies: CompaniesService,
    private readonly settings: CompanySettingsService,
    private readonly storage: ObjectStorage,
    private readonly plans: LightingPlanContentBuilder,
  ) {}

  async render(ctx: JobContext, document: DocumentRow): Promise<RenderedPdf> {
    const content = await ctx.tenant(async (tx): Promise<HandoverPackContent> => {
      const [handover] = await tx
        .select()
        .from(handovers)
        .where(eq(handovers.documentId, document.id));
      const signoff = handover ? await this.handovers.signoffOf(tx, handover.id) : null;

      if (!handover || !signoff) {
        throw new PermanentJobError(
          'handover_not_found',
          `No signed-off handover has document ${document.id}`,
        );
      }

      const project = await this.projects.requireInTx(tx, handover.projectId);
      const job = await this.installs.requireInTx(tx, handover.installJobId);
      const client = project.propertyId
        ? (await this.customers.clientSummaries(tx, [project.propertyId])).get(project.propertyId)
        : undefined;
      const company = await this.companies.getCurrent();
      const settings = await this.settings.getInTx(tx);
      const logo = settings.logoStorageKey ? await this.storage.get(settings.logoStorageKey) : null;
      const date = (at: Date) =>
        new Intl.DateTimeFormat('en-US', { dateStyle: 'long', timeZone: settings.timezone }).format(
          at,
        );

      // The as-built plan, numbered the way the pack numbers fixtures. No plan, no plan pages.
      const plan = await this.plans
        .build(tx, { ...document, title: `As-built lighting plan: ${project.name}` })
        .catch((error: unknown) => {
          if (error instanceof PermanentJobError) {
            return null;
          }

          throw error;
        });
      const numbers = new Map(
        (plan?.fixtureRows ?? []).map((row) => [row.planFixtureId, row.number]),
      );
      const fixtures = (await this.handovers.fixturesInTx(tx, handover))
        .map((fixture, index) => ({
          number: numbers.get(fixture.planFixtureId) ?? index + 1,
          name: fixture.fixtureName,
          label: fixture.label,
          aimDeg: fixture.aiming?.aimDeg ?? null,
          beamDeg: fixture.aiming?.beamDeg ?? null,
          brightnessPct: fixture.aiming?.brightnessPct ?? null,
          lamp: fixture.aiming?.lamp ?? null,
          colorTempK: fixture.aiming?.colorTempK ?? null,
        }))
        .sort((a, b) => a.number - b.number);
      const photos = (await this.installs.readyPhotosInTx(tx, job.id))
        .filter(({ photo }) => photo.phase === 'after' || photo.phase === 'night')
        .slice(-MAX_PHOTOS);
      const photoBytes = await Promise.all(
        photos.map(async ({ photo, media }) => {
          const file = await this.media.read(media).catch(() => null);

          return file
            ? {
                bytes: file.body,
                contentType: file.contentType,
                caption: photo.caption ?? (photo.phase === 'night' ? 'At night' : 'After install'),
              }
            : null;
        }),
      );

      return {
        projectName: project.name,
        completedOn: date(handover.completedAt ?? signoff.signedAt),
        company: {
          name: company.name,
          contactPhone: settings.contactPhone,
          contactEmail: settings.contactEmail,
          accent: parseHexColor(company.branding.primaryColor),
          logo: logo ? { bytes: logo.body, contentType: logo.contentType } : undefined,
        },
        client: client ? { name: client.name, address: client.formattedAddress } : null,
        installedOn: job.completedAt ? date(job.completedAt) : null,
        fixtures,
        controls: handover.controls,
        warrantyTerms: settings.warrantyTerms,
        careGuide: settings.careGuide?.trim() || DEFAULT_CARE_GUIDE,
        followUps: (await this.handovers.punchItemsOf(tx, handover.id))
          .filter((item) => item.status === 'open')
          .map((item) => item.title),
        notes: handover.notes,
        photos: photoBytes.filter((photo) => photo !== null),
        signoff: {
          signerName: signoff.signerName,
          signedOn: date(signoff.signedAt),
          signaturePng: signoff.signaturePng ? Buffer.from(signoff.signaturePng, 'base64') : null,
          consentText: signoff.consentText,
          summarySha256: signoff.summarySha256,
        },
        planPdf: plan ? (await renderLightingPlan(plan)).bytes : null,
      };
    });

    return renderHandoverPack(content);
  }
}
