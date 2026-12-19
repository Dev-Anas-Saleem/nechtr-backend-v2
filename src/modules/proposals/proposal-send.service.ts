import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';

import { AppError } from '../../common/errors/app-error.js';
import { RequestContext } from '../../common/request-context.js';
import { APP_ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.js';
import { DatabaseService, type Tx } from '../../database/database.service.js';
import { proposalOptions, proposals } from '../../database/schema/index.js';
import { AuditService } from '../audit/audit.service.js';
import type { ClientLinkDto } from '../client-links/client-links.dto.js';
import { ClientLinksService, toSentDto } from '../client-links/client-links.service.js';
import { CompanySettingsService } from '../companies/company-settings.service.js';
import { DocumentsService } from '../documents/documents.service.js';
import { DomainEventsService } from '../jobs/events/domain-events.service.js';
import { ProjectsService } from '../projects/projects.service.js';
import type { ProposalSentDto, SendProposalDto } from './proposals.dto.js';
import { ProposalsService, viewStatus, type ProposalRow } from './proposals.service.js';

const DAY_MS = 86_400_000;

/**
 * Sends a proposal to the client through a secure link. The first send freezes it: each option's
 * items and price are copied onto it, the pricing settings are kept with it, the PDF is made,
 * and the project moves to proposed. Sending again (a new email, a QR code at the table) makes a
 * new link to the same frozen proposal.
 */
@Injectable()
export class ProposalSendService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly context: RequestContext,
    private readonly events: DomainEventsService,
    private readonly proposals: ProposalsService,
    private readonly projects: ProjectsService,
    private readonly settings: CompanySettingsService,
    private readonly documents: DocumentsService,
    private readonly links: ClientLinksService,
    @Inject(APP_ENV) private readonly env: Env,
  ) {}

  async send(id: string, input: SendProposalDto): Promise<ProposalSentDto> {
    this.context.requireActor();

    return this.db.tenant(async (tx) => {
      const found = await this.proposals.requireInTx(tx, id, true);
      const status = viewStatus(found);

      if (status !== 'draft' && status !== 'sent') {
        throw AppError.conflict(
          'proposal_not_sendable',
          status === 'expired'
            ? 'This proposal has expired. Revise it to send a new one.'
            : `This proposal is ${status}. Revise it to send a new one.`,
          { proposalStatus: status },
        );
      }

      const firstSend = status === 'draft';
      const proposal = firstSend ? await this.freeze(tx, found) : found;
      const now = Date.now();
      const sent = await this.links.deliverInTx(tx, {
        channel: input.channel,
        to: input.to,
        note: input.note,
        purpose: 'proposal',
        documentId: proposal.documentId,
        proposalId: id,
        projectId: proposal.projectId,
        customerId: proposal.customerId,
        title: proposal.title,
        intent: 'sign',
        expiresAt: new Date(
          input.expiresInDays
            ? now + input.expiresInDays * DAY_MS
            : Math.max(
                now + this.env.CLIENT_LINK_TTL_DAYS * DAY_MS,
                proposal.validUntil!.getTime(),
              ),
        ),
      });

      await this.audit.record(tx, {
        action: 'proposal.sent',
        targetType: 'proposal',
        targetId: id,
        projectId: proposal.projectId,
        metadata: {
          number: proposal.number,
          firstSend,
          linkId: sent.link.id,
          channel: sent.channel,
          recipient: sent.recipient,
          messageId: sent.queued?.message.id ?? null,
          documentId: proposal.documentId,
        },
      });

      if (firstSend) {
        await this.events.publish(tx, {
          type: 'proposal.sent',
          projectId: proposal.projectId,
          data: {
            proposalId: id,
            number: proposal.number,
            title: proposal.title,
            customerId: proposal.customerId,
          },
        });
      }

      const document = await this.documents.requireInTx(tx, proposal.documentId!);

      const delivered = toSentDto(this.links.toDto(sent.link), sent.queued);

      return {
        link: delivered.link,
        message: delivered.message,
        job: delivered.job,
        proposal: await this.proposals.toDtoInTx(tx, proposal),
        document: await this.documents.toDtoInTx(tx, document),
      };
    });
  }

  async listLinks(id: string): Promise<ClientLinkDto[]> {
    return this.db.tenant(async (tx) => {
      await this.proposals.requireInTx(tx, id);

      return this.links.listForProposalInTx(tx, id);
    });
  }

  /**
   * Copies items and prices onto the options, keeps the pricing settings, starts the PDF, and
   * moves the project to proposed. Refuses options that would quote a wrong price.
   */
  private async freeze(tx: Tx, proposal: ProposalRow): Promise<ProposalRow> {
    const actor = this.context.requireActor();
    const options = await this.proposals.optionsOf(tx, proposal.id);

    if (options.length === 0) {
      throw new AppError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'proposal_has_no_options',
        'Add at least one option before sending',
      );
    }

    const priced = await this.proposals.pricedOptions(tx, proposal, options);
    const free = priced.filter((entry) => entry.price.totalCents <= 0);
    const unpriced = priced.filter((entry) => entry.unpricedLines > 0);

    if (free.length > 0) {
      throw new AppError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'option_unpriced',
        `${names(free)} would cost the client nothing. Add a BOM, a material cost or labor hours.`,
        { optionIds: free.map((entry) => entry.option.id) },
      );
    }

    if (unpriced.length > 0) {
      throw new AppError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'option_has_unpriced_lines',
        `${names(unpriced)} has parts no supplier prices. Price them with a supplier or type in the material cost.`,
        { optionIds: unpriced.map((entry) => entry.option.id) },
      );
    }

    for (const entry of priced) {
      await tx
        .update(proposalOptions)
        .set({
          items: entry.items,
          price: entry.price,
          updatedAt: new Date(),
          version: sql`${proposalOptions.version} + 1`,
        })
        .where(eq(proposalOptions.id, entry.option.id));
    }

    const project = await this.projects.requireInTx(tx, proposal.projectId);
    const client = await this.proposals.clientOf(tx, project.propertyId);
    const settings = await this.settings.getInTx(tx);
    const customerId = client?.customerId ?? proposal.customerId;
    const { document } = await this.documents.createInTx(tx, {
      projectId: proposal.projectId,
      customerId,
      kind: 'proposal',
      title: `Proposal ${proposal.number}: ${proposal.title}`,
    });
    const now = new Date();
    const [sent] = await tx
      .update(proposals)
      .set({
        status: 'sent',
        customerId,
        currency: settings.currency,
        pricing: CompanySettingsService.pricing(settings),
        sentAt: now,
        sentBy: actor.userId,
        validUntil: new Date(now.getTime() + proposal.validDays * DAY_MS),
        documentId: document.id,
        updatedAt: now,
        updatedBy: actor.userId,
        version: sql`${proposals.version} + 1`,
      })
      .where(eq(proposals.id, proposal.id))
      .returning();

    await this.projects.advanceStageInTx(tx, proposal.projectId, 'proposed');

    return sent!;
  }
}

function names(entries: { option: { name: string } }[]): string {
  return entries.map((entry) => `"${entry.option.name}"`).join(', ');
}
