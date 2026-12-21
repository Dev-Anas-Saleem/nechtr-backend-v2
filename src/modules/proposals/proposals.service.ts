import { HttpStatus, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, inArray, max, sql } from 'drizzle-orm';

import { AppError } from '../../common/errors/app-error.js';
import { newId } from '../../common/ids.js';
import { RequestContext } from '../../common/request-context.js';
import { DatabaseService, type Tx } from '../../database/database.service.js';
import { proposalOptions, proposals } from '../../database/schema/index.js';
import { AuditService } from '../audit/audit.service.js';
import { BomsService } from '../bom/boms.service.js';
import { ClientLinksService } from '../client-links/client-links.service.js';
import { CompanySettingsService } from '../companies/company-settings.service.js';
import type { PricingSettings } from '../companies/pricing.js';
import type { ClientSummaryDto } from '../customers/customers.dto.js';
import { CustomersService } from '../customers/customers.service.js';
import { ProjectsService } from '../projects/projects.service.js';
import { priceOption, type PricedOption } from './option-pricing.js';
import {
  MAX_PROPOSAL_OPTIONS,
  type CreateProposalDto,
  type CreateProposalOptionDto,
  type ProposalDto,
  type ProposalOptionDto,
  type ProposalOptionInputDto,
  type ProposalViewStatus,
  type UpdateProposalDto,
  type UpdateProposalOptionDto,
} from './proposals.dto.js';

export type ProposalRow = typeof proposals.$inferSelect;
export type ProposalOptionRow = typeof proposalOptions.$inferSelect;

/** Numbers start here, so the first proposal a client sees doesn't read "#1". */
const FIRST_NUMBER = 1001;

const AUDITED = ['title', 'intro', 'terms', 'validDays', 'recommendedOptionId'] as const;

/**
 * Proposals: priced options (good, better, best) for a project, edited as drafts. Every change is
 * audited against the project. Sending and signing (see the send and signing services) freeze a
 * proposal; after that it can only be withdrawn or revised into a new draft.
 */
@Injectable()
export class ProposalsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly context: RequestContext,
    private readonly projects: ProjectsService,
    private readonly customers: CustomersService,
    private readonly settings: CompanySettingsService,
    private readonly boms: BomsService,
    private readonly links: ClientLinksService,
  ) {}

  async create(projectId: string, input: CreateProposalDto): Promise<ProposalDto> {
    const { companyId } = this.context.requireTenant();
    const actor = this.context.requireActor();
    const options = input.options ?? [];

    if (input.recommendedOption !== undefined && input.recommendedOption >= options.length) {
      throw new AppError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'recommended_option_invalid',
        'recommendedOption must be the index of one of the options',
      );
    }

    return this.db.tenant(async (tx) => {
      const project = await this.projects.requireInTx(tx, projectId);
      const settings = await this.settings.getInTx(tx);
      const client = await this.clientOf(tx, project.propertyId);
      const id = newId();
      const optionIds = options.map(() => newId());

      for (const option of options) {
        await this.checkBom(tx, projectId, option.bomId);
      }

      const [created] = await tx
        .insert(proposals)
        .values({
          id,
          companyId,
          projectId,
          customerId: client?.customerId ?? null,
          number: await this.nextNumber(tx, companyId),
          title: input.title ?? `Lighting proposal: ${project.name}`,
          intro: input.intro ?? null,
          terms: input.terms ?? settings.proposalTerms,
          validDays: input.validDays ?? settings.proposalValidDays,
          currency: settings.currency,
          recommendedOptionId:
            input.recommendedOption === undefined ? null : optionIds[input.recommendedOption],
          createdBy: actor.userId,
          updatedBy: actor.userId,
        })
        .returning();

      if (options.length > 0) {
        await tx.insert(proposalOptions).values(
          options.map((option, position) => ({
            ...optionValues(option),
            id: optionIds[position]!,
            companyId,
            proposalId: id,
            position,
            createdBy: actor.userId,
            updatedBy: actor.userId,
          })),
        );
      }

      await this.audit.record(tx, {
        action: 'proposal.created',
        targetType: 'proposal',
        targetId: id,
        projectId,
        after: { ...pickAudited(created!), options: options.map((option) => option.name) },
        metadata: { number: created!.number },
      });

      return this.toDtoInTx(tx, created!);
    });
  }

  async listForProject(projectId: string): Promise<ProposalDto[]> {
    return this.db.tenant(async (tx) => {
      await this.projects.requireInTx(tx, projectId);

      const rows = await tx
        .select()
        .from(proposals)
        .where(eq(proposals.projectId, projectId))
        .orderBy(desc(proposals.createdAt), desc(proposals.id))
        .limit(50);

      const dtos: ProposalDto[] = [];

      // One at a time: a transaction runs one query at a time.
      for (const row of rows) {
        dtos.push(await this.toDtoInTx(tx, row));
      }

      return dtos;
    });
  }

  async get(id: string): Promise<ProposalDto> {
    return this.db.tenant(async (tx) => this.toDtoInTx(tx, await this.requireInTx(tx, id)));
  }

  async update(id: string, input: UpdateProposalDto): Promise<ProposalDto> {
    const actor = this.context.requireActor();

    return this.db.tenant(async (tx) => {
      const before = await this.requireDraftInTx(tx, id);

      if (before.version !== input.version) {
        throw AppError.versionConflict('proposal', await this.toDtoInTx(tx, before));
      }

      if (input.recommendedOptionId) {
        await this.requireOption(tx, id, input.recommendedOptionId);
      }

      const [after] = await tx
        .update(proposals)
        .set({
          ...(input.title !== undefined && { title: input.title }),
          ...(input.intro !== undefined && { intro: input.intro }),
          ...(input.terms !== undefined && { terms: input.terms }),
          ...(input.validDays !== undefined && { validDays: input.validDays }),
          ...(input.recommendedOptionId !== undefined && {
            recommendedOptionId: input.recommendedOptionId,
          }),
          updatedAt: new Date(),
          updatedBy: actor.userId,
          version: sql`${proposals.version} + 1`,
        })
        .where(eq(proposals.id, id))
        .returning();

      await this.audit.record(tx, {
        action: 'proposal.updated',
        targetType: 'proposal',
        targetId: id,
        projectId: before.projectId,
        before: pickAudited(before),
        after: pickAudited(after!),
      });

      return this.toDtoInTx(tx, after!);
    });
  }

  /** Only drafts can be deleted. A sent proposal is withdrawn instead, and kept. */
  async remove(id: string): Promise<void> {
    await this.db.tenant(async (tx) => {
      const before = await this.requireDraftInTx(tx, id);

      await tx.delete(proposals).where(eq(proposals.id, id));
      await this.audit.record(tx, {
        action: 'proposal.deleted',
        targetType: 'proposal',
        targetId: id,
        projectId: before.projectId,
        before: pickAudited(before),
        metadata: { number: before.number },
      });
    });
  }

  async addOption(id: string, input: CreateProposalOptionDto): Promise<ProposalDto> {
    const { companyId } = this.context.requireTenant();
    const actor = this.context.requireActor();

    return this.db.tenant(async (tx) => {
      const proposal = await this.requireDraftInTx(tx, id);
      const existing = await this.optionsOf(tx, id);

      if (existing.length >= MAX_PROPOSAL_OPTIONS) {
        throw AppError.conflict(
          'too_many_options',
          `A proposal has at most ${MAX_PROPOSAL_OPTIONS} options`,
        );
      }

      await this.checkBom(tx, proposal.projectId, input.bomId);

      const optionId = newId();

      await tx.insert(proposalOptions).values({
        ...optionValues(input),
        id: optionId,
        companyId,
        proposalId: id,
        position: existing.length,
        createdBy: actor.userId,
        updatedBy: actor.userId,
      });
      await this.reorder(tx, [...existing.map((o) => o.id), optionId], optionId, input.position);
      await this.audit.record(tx, {
        action: 'proposal.option_added',
        targetType: 'proposal',
        targetId: id,
        projectId: proposal.projectId,
        after: { ...optionValues(input) },
        metadata: { optionId },
      });

      return this.toDtoInTx(tx, await this.touch(tx, proposal));
    });
  }

  async updateOption(
    id: string,
    optionId: string,
    input: UpdateProposalOptionDto,
  ): Promise<ProposalDto> {
    const actor = this.context.requireActor();

    return this.db.tenant(async (tx) => {
      const proposal = await this.requireDraftInTx(tx, id);
      const before = await this.requireOption(tx, id, optionId);

      if (before.version !== input.version) {
        throw AppError.versionConflict('option', await this.toDtoInTx(tx, proposal));
      }

      if (input.bomId) {
        await this.checkBom(tx, proposal.projectId, input.bomId);
      }

      const [after] = await tx
        .update(proposalOptions)
        .set({
          ...(input.name !== undefined && { name: input.name }),
          ...(input.description !== undefined && { description: input.description }),
          ...(input.bomId !== undefined && { bomId: input.bomId }),
          ...(input.materialCostCents !== undefined && {
            materialCostCents: input.materialCostCents,
          }),
          ...(input.laborHours !== undefined && { laborHours: input.laborHours }),
          ...(input.discountCents !== undefined && { discountCents: input.discountCents }),
          updatedAt: new Date(),
          updatedBy: actor.userId,
          version: sql`${proposalOptions.version} + 1`,
        })
        .where(eq(proposalOptions.id, optionId))
        .returning();

      if (input.position !== undefined && input.position !== before.position) {
        const ids = (await this.optionsOf(tx, id)).map((option) => option.id);

        await this.reorder(tx, ids, optionId, input.position);
      }

      await this.audit.record(tx, {
        action: 'proposal.option_changed',
        targetType: 'proposal',
        targetId: id,
        projectId: proposal.projectId,
        before: pickOption(before),
        after: pickOption(after!),
        metadata: { optionId },
      });

      return this.toDtoInTx(tx, await this.touch(tx, proposal));
    });
  }

  async removeOption(id: string, optionId: string): Promise<ProposalDto> {
    return this.db.tenant(async (tx) => {
      const proposal = await this.requireDraftInTx(tx, id);
      const before = await this.requireOption(tx, id, optionId);

      await tx.delete(proposalOptions).where(eq(proposalOptions.id, optionId));
      await this.reorder(
        tx,
        (await this.optionsOf(tx, id)).map((option) => option.id),
      );
      await this.audit.record(tx, {
        action: 'proposal.option_removed',
        targetType: 'proposal',
        targetId: id,
        projectId: proposal.projectId,
        before: pickOption(before),
        metadata: { optionId },
      });

      const cleared =
        proposal.recommendedOptionId === optionId
          ? { ...proposal, recommendedOptionId: null }
          : proposal;

      return this.toDtoInTx(tx, await this.touch(tx, cleared));
    });
  }

  /**
   * Starts a new draft from any proposal that is no longer a draft: same options, live prices
   * again. A sent proposal it replaces is withdrawn in the same step, so the client can't sign
   * the old one.
   */
  async revise(id: string): Promise<ProposalDto> {
    const { companyId } = this.context.requireTenant();
    const actor = this.context.requireActor();

    return this.db.tenant(async (tx) => {
      const source = await this.requireInTx(tx, id, true);

      if (source.status === 'draft' || source.status === 'signed') {
        throw AppError.conflict(
          source.status === 'draft' ? 'proposal_is_draft' : 'proposal_signed',
          source.status === 'draft'
            ? 'This proposal is still a draft: edit it instead'
            : 'This proposal is signed. Start a new proposal for a change order.',
        );
      }

      if (source.status === 'sent') {
        await this.withdrawInTx(tx, source, 'revised');
      }

      const project = await this.projects.requireInTx(tx, source.projectId);
      const client = await this.clientOf(tx, project.propertyId);
      const sourceOptions = await this.optionsOf(tx, id);
      const optionIds = new Map(sourceOptions.map((option) => [option.id, newId()]));
      const revisionId = newId();
      const [created] = await tx
        .insert(proposals)
        .values({
          id: revisionId,
          companyId,
          projectId: source.projectId,
          customerId: client?.customerId ?? source.customerId,
          number: await this.nextNumber(tx, companyId),
          title: source.title,
          intro: source.intro,
          terms: source.terms,
          validDays: source.validDays,
          currency: source.currency,
          recommendedOptionId: source.recommendedOptionId
            ? (optionIds.get(source.recommendedOptionId) ?? null)
            : null,
          revisionOf: id,
          createdBy: actor.userId,
          updatedBy: actor.userId,
        })
        .returning();

      if (sourceOptions.length > 0) {
        await tx.insert(proposalOptions).values(
          sourceOptions.map((option) => ({
            id: optionIds.get(option.id)!,
            companyId,
            proposalId: revisionId,
            position: option.position,
            name: option.name,
            description: option.description,
            bomId: option.bomId,
            materialCostCents: option.materialCostCents,
            laborHours: option.laborHours,
            discountCents: option.discountCents,
            createdBy: actor.userId,
            updatedBy: actor.userId,
          })),
        );
      }

      await this.audit.record(tx, {
        action: 'proposal.revised',
        targetType: 'proposal',
        targetId: revisionId,
        projectId: source.projectId,
        metadata: { revisionOf: id, number: created!.number, previousNumber: source.number },
      });

      return this.toDtoInTx(tx, created!);
    });
  }

  /** Takes a sent proposal back: the client can no longer sign it (audited). */
  async withdraw(id: string): Promise<ProposalDto> {
    return this.db.tenant(async (tx) => {
      const proposal = await this.requireInTx(tx, id, true);

      if (proposal.status !== 'sent') {
        throw AppError.conflict(
          'proposal_not_sent',
          'Only a sent proposal can be withdrawn. Delete a draft instead.',
        );
      }

      return this.toDtoInTx(tx, await this.withdrawInTx(tx, proposal, 'withdrawn'));
    });
  }

  // ---- For the other services in this module ----

  async requireInTx(tx: Tx, id: string, forUpdate = false): Promise<ProposalRow> {
    const query = tx.select().from(proposals).where(eq(proposals.id, id));
    const [row] = forUpdate ? await query.for('update') : await query;

    if (!row) {
      throw AppError.notFound('proposal');
    }

    return row;
  }

  /**
   * For delivery (orders, invoices): the project's signed proposal with the option the client
   * chose. The latest signed one, when a revision was signed too. Null when none is signed.
   */
  async signedForProjectInTx(
    tx: Tx,
    projectId: string,
  ): Promise<{ proposal: ProposalRow; option: ProposalOptionRow } | null> {
    const [proposal] = await tx
      .select()
      .from(proposals)
      .where(and(eq(proposals.projectId, projectId), eq(proposals.status, 'signed')))
      .orderBy(desc(proposals.signedAt), desc(proposals.id))
      .limit(1);

    if (!proposal) {
      return null;
    }

    const option = (await this.optionsOf(tx, proposal.id)).find(
      (candidate) => candidate.id === proposal.acceptedOptionId,
    );

    return option ? { proposal, option } : null;
  }

  async optionsOf(tx: Tx, proposalId: string): Promise<ProposalOptionRow[]> {
    return tx
      .select()
      .from(proposalOptions)
      .where(eq(proposalOptions.proposalId, proposalId))
      .orderBy(asc(proposalOptions.position), asc(proposalOptions.createdAt));
  }

  /** Each option's items and price: as frozen once sent, live from the BOM and settings before. */
  async pricedOptions(
    tx: Tx,
    proposal: ProposalRow,
    options: ProposalOptionRow[],
  ): Promise<(PricedOption & { option: ProposalOptionRow })[]> {
    if (proposal.status !== 'draft') {
      return options.map((option) => ({
        option,
        items: option.items ?? [],
        price: option.price!,
        materialCostSource:
          option.materialCostCents !== null ? 'manual' : option.bomId ? 'bom' : 'none',
        unpricedLines: 0,
      }));
    }

    const pricing = CompanySettingsService.pricing(await this.settings.getInTx(tx));

    const priced: (PricedOption & { option: ProposalOptionRow })[] = [];

    for (const option of options) {
      priced.push({ option, ...(await this.livePrice(tx, proposal.projectId, option, pricing)) });
    }

    return priced;
  }

  async toDtoInTx(tx: Tx, row: ProposalRow): Promise<ProposalDto> {
    const priced = await this.pricedOptions(tx, row, await this.optionsOf(tx, row.id));
    const project = await this.projects.requireInTx(tx, row.projectId).catch(() => null);
    const client =
      (await this.clientOf(tx, project?.propertyId ?? null)) ??
      (row.customerId ? await this.customerSummary(tx, row.customerId) : null);

    return {
      id: row.id,
      projectId: row.projectId,
      client,
      number: row.number,
      title: row.title,
      intro: row.intro,
      terms: row.terms,
      validDays: row.validDays,
      status: viewStatus(row),
      recommendedOptionId: row.recommendedOptionId,
      revisionOf: row.revisionOf,
      currency: row.currency,
      options: priced.map(({ option, ...rest }) => toOptionDto(option, rest, row)),
      sentAt: row.sentAt,
      validUntil: row.validUntil,
      documentId: row.documentId,
      signedDocumentId: row.signedDocumentId,
      acceptedOptionId: row.acceptedOptionId,
      signedAt: row.signedAt,
      declinedAt: row.declinedAt,
      declineReason: row.declineReason,
      withdrawnAt: row.withdrawnAt,
      version: row.version,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }

  async clientOf(tx: Tx, propertyId: string | null): Promise<ClientSummaryDto | null> {
    if (!propertyId) {
      return null;
    }

    return (await this.customers.clientSummaries(tx, [propertyId])).get(propertyId) ?? null;
  }

  /** Marks a sent proposal withdrawn and turns off its links (audited). */
  async withdrawInTx(
    tx: Tx,
    proposal: ProposalRow,
    reason: 'withdrawn' | 'revised',
  ): Promise<ProposalRow> {
    const [after] = await tx
      .update(proposals)
      .set({
        status: 'withdrawn',
        withdrawnAt: new Date(),
        updatedAt: new Date(),
        updatedBy: this.context.actor?.userId ?? null,
        version: sql`${proposals.version} + 1`,
      })
      .where(eq(proposals.id, proposal.id))
      .returning();

    const revokedLinks = await this.links.revokeForProposalInTx(tx, proposal.id);

    await this.audit.record(tx, {
      action: 'proposal.withdrawn',
      targetType: 'proposal',
      targetId: proposal.id,
      projectId: proposal.projectId,
      metadata: { reason, number: proposal.number, revokedLinks },
    });

    return after!;
  }

  // ---- Internals ----

  private async requireDraftInTx(tx: Tx, id: string): Promise<ProposalRow> {
    const row = await this.requireInTx(tx, id, true);

    if (row.status !== 'draft') {
      throw AppError.conflict(
        'proposal_not_draft',
        'A sent proposal cannot be changed. Revise it to make a new version.',
      );
    }

    return row;
  }

  private async requireOption(
    tx: Tx,
    proposalId: string,
    optionId: string,
  ): Promise<ProposalOptionRow> {
    const [row] = await tx
      .select()
      .from(proposalOptions)
      .where(and(eq(proposalOptions.id, optionId), eq(proposalOptions.proposalId, proposalId)));

    if (!row) {
      throw AppError.notFound('option');
    }

    return row;
  }

  private async checkBom(
    tx: Tx,
    projectId: string,
    bomId: string | null | undefined,
  ): Promise<void> {
    if (bomId) {
      await this.boms.requireInTx(tx, projectId, bomId);
    }
  }

  private async livePrice(
    tx: Tx,
    projectId: string,
    option: ProposalOptionRow,
    pricing: PricingSettings,
  ): Promise<PricedOption> {
    const bom = option.bomId
      ? await this.boms.forProposalInTx(tx, projectId, option.bomId).catch((error: unknown) => {
          // A BOM deleted after it was chosen: price the option without it.
          if (error instanceof AppError && error.code === 'bom_not_found') {
            return undefined;
          }

          throw error;
        })
      : undefined;

    return priceOption(
      {
        materialCostCents: option.materialCostCents,
        laborHours: option.laborHours,
        discountCents: option.discountCents,
        bom,
      },
      pricing,
    );
  }

  private async customerSummary(tx: Tx, customerId: string): Promise<ClientSummaryDto | null> {
    const customer = await this.customers.requireInTx(tx, customerId).catch(() => null);

    return customer
      ? {
          customerId: customer.id,
          name: customer.name,
          email: customer.email,
          phone: customer.phone,
          preferredChannel: customer.preferredChannel,
          propertyId: '',
          propertyLabel: null,
          formattedAddress: null,
        }
      : null;
  }

  /** The company's next proposal number. The lock makes two at once take turns. */
  private async nextNumber(tx: Tx, companyId: string): Promise<number> {
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtextextended(${`proposal_number:${companyId}`}, 0))`,
    );

    const [row] = await tx
      .select({ last: max(proposals.number) })
      .from(proposals)
      .where(eq(proposals.companyId, companyId));

    return row?.last ? row.last + 1 : FIRST_NUMBER;
  }

  /** Sets positions 0..n-1 in the given order, with `movedId` (if any) moved to `position`. */
  private async reorder(tx: Tx, ids: string[], movedId?: string, position?: number): Promise<void> {
    const order = ids.filter((id) => id !== movedId);

    if (movedId) {
      order.splice(Math.min(position ?? order.length, order.length), 0, movedId);
    }

    const rows = await tx
      .select({ id: proposalOptions.id, position: proposalOptions.position })
      .from(proposalOptions)
      .where(inArray(proposalOptions.id, order));
    const current = new Map(rows.map((row) => [row.id, row.position]));

    for (const [index, id] of order.entries()) {
      if (current.get(id) !== index) {
        await tx.update(proposalOptions).set({ position: index }).where(eq(proposalOptions.id, id));
      }
    }
  }

  /** Bumps the proposal's version when its options change, so stale edits are caught. */
  private async touch(tx: Tx, proposal: ProposalRow): Promise<ProposalRow> {
    const [row] = await tx
      .update(proposals)
      .set({
        recommendedOptionId: proposal.recommendedOptionId,
        updatedAt: new Date(),
        updatedBy: this.context.actor?.userId ?? null,
        version: sql`${proposals.version} + 1`,
      })
      .where(eq(proposals.id, proposal.id))
      .returning();

    return row!;
  }
}

export function viewStatus(row: ProposalRow, now = new Date()): ProposalViewStatus {
  if (row.status === 'sent' && row.validUntil && row.validUntil.getTime() <= now.getTime()) {
    return 'expired';
  }

  return row.status;
}

function optionValues(input: ProposalOptionInputDto) {
  return {
    name: input.name,
    description: input.description ?? null,
    bomId: input.bomId ?? null,
    materialCostCents: input.materialCostCents ?? null,
    laborHours: input.laborHours ?? 0,
    discountCents: input.discountCents ?? 0,
  };
}

function toOptionDto(
  option: ProposalOptionRow,
  priced: PricedOption,
  proposal: ProposalRow,
): ProposalOptionDto {
  return {
    id: option.id,
    position: option.position,
    name: option.name,
    description: option.description,
    bomId: option.bomId,
    materialCostCents: option.materialCostCents,
    materialCostSource: priced.materialCostSource,
    unpricedLines: priced.unpricedLines,
    laborHours: option.laborHours,
    discountCents: option.discountCents,
    items: priced.items,
    price: priced.price,
    recommended: proposal.recommendedOptionId === option.id,
    version: option.version,
  };
}

function pickAudited(row: ProposalRow): Record<string, unknown> {
  return Object.fromEntries(AUDITED.map((key) => [key, row[key]]));
}

function pickOption(row: ProposalOptionRow): Record<string, unknown> {
  return {
    name: row.name,
    description: row.description,
    bomId: row.bomId,
    materialCostCents: row.materialCostCents,
    laborHours: row.laborHours,
    discountCents: row.discountCents,
    position: row.position,
  };
}
