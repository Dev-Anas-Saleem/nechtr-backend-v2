import { Injectable } from '@nestjs/common';
import { and, asc, eq, sql, type SQL } from 'drizzle-orm';

import { AppError } from '../../common/errors/app-error.js';
import { newId } from '../../common/ids.js';
import { RequestContext } from '../../common/request-context.js';
import { DatabaseService, type Tx } from '../../database/database.service.js';
import { serviceAgreements } from '../../database/schema/index.js';
import { AuditService } from '../audit/audit.service.js';
import {
  CompanySettingsService,
  type EffectiveSettings,
} from '../companies/company-settings.service.js';
import { CustomersService } from '../customers/customers.service.js';
import { DomainEventsService } from '../jobs/events/domain-events.service.js';
import { InvoicesService } from '../payments/invoices.service.js';
import { ProjectsService } from '../projects/projects.service.js';
import { addDays, firstVisitDue, termEndsOn, todayIn } from './care-dates.js';
import { ServicePlansService } from './service-plans.service.js';
import { ServiceVisitsService } from './service-visits.service.js';
import type {
  CancelServiceAgreementDto,
  CreateServiceAgreementDto,
  OpenMaintenanceVisitDto,
  ServiceAgreementDto,
  ServiceAgreementQueryDto,
  ServiceVisitDto,
  UpdateServiceAgreementDto,
} from './service.dto.js';

export type ServiceAgreementRow = typeof serviceAgreements.$inferSelect;

const MAX_LIST = 500;

/**
 * Clients signed up to a service plan: one active agreement per property. Signing up copies the
 * plan, sets the first maintenance visit due one interval in, drafts the invoice for the term and
 * moves the project to in_service. The worker renews terms that end (or lets them expire).
 */
@Injectable()
export class ServiceAgreementsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly context: RequestContext,
    private readonly events: DomainEventsService,
    private readonly projects: ProjectsService,
    private readonly customers: CustomersService,
    private readonly settings: CompanySettingsService,
    private readonly invoices: InvoicesService,
    private readonly plans: ServicePlansService,
    private readonly visits: ServiceVisitsService,
  ) {}

  async create(projectId: string, input: CreateServiceAgreementDto): Promise<ServiceAgreementDto> {
    const { companyId } = this.context.requireTenant();
    const userId = this.context.requireActor().userId;
    const id = input.id ?? newId();

    return this.db.tenant(async (tx) => {
      const [replay] = await tx
        .select()
        .from(serviceAgreements)
        .where(eq(serviceAgreements.id, id));

      if (replay) {
        if (replay.projectId !== projectId) {
          throw AppError.conflict('id_conflict', 'This id is already used. Generate a new one.');
        }

        return this.toDtoInTx(tx, replay);
      }

      const project = await this.projects.requireInTx(tx, projectId, true);

      if (!project.propertyId) {
        throw AppError.conflict('property_required', 'Give the project a client property first');
      }

      const plan = await this.plans.requireInTx(tx, input.planId);

      if (!plan.active) {
        throw AppError.conflict('plan_inactive', 'This plan is switched off for new sign-ups');
      }

      const [existing] = await tx
        .select({ id: serviceAgreements.id })
        .from(serviceAgreements)
        .where(
          and(
            eq(serviceAgreements.propertyId, project.propertyId),
            eq(serviceAgreements.status, 'active'),
          ),
        );

      if (existing) {
        throw AppError.conflict(
          'agreement_exists',
          'This property is already on a service plan. Cancel it first to change plans.',
          { agreementId: existing.id },
        );
      }

      const settings = await this.settings.getInTx(tx);
      const startsOn = input.startsOn ?? todayIn(settings.timezone);
      const client = (await this.customers.clientSummaries(tx, [project.propertyId])).get(
        project.propertyId,
      );
      const [created] = await tx
        .insert(serviceAgreements)
        .values({
          id,
          companyId,
          propertyId: project.propertyId,
          projectId,
          customerId: client?.customerId ?? null,
          planId: plan.id,
          planName: plan.name,
          visitsPerYear: plan.visitsPerYear,
          priceCents: input.priceCents ?? plan.priceCents,
          currency: settings.currency,
          termMonths: plan.termMonths,
          checklist: plan.checklist,
          startsOn,
          termStartsOn: startsOn,
          termEndsOn: termEndsOn(startsOn, plan.termMonths),
          autoRenew: input.autoRenew ?? true,
          nextVisitDueOn: firstVisitDue(startsOn, plan.visitsPerYear),
          notes: input.notes ?? null,
          createdBy: userId,
          updatedBy: userId,
        })
        .returning();
      const invoiceId =
        input.draftInvoice === false
          ? null
          : await this.draftTermInvoiceInTx(tx, created!, settings);
      const agreement = invoiceId
        ? (
            await tx
              .update(serviceAgreements)
              .set({ invoiceId })
              .where(eq(serviceAgreements.id, id))
              .returning()
          )[0]!
        : created!;

      await this.audit.record(tx, {
        action: 'service_agreement.created',
        targetType: 'service_agreement',
        targetId: id,
        projectId,
        after: pickAudited(agreement),
        metadata: { planId: plan.id, invoiceId },
      });
      await this.events.publish(tx, {
        type: 'service_agreement.started',
        projectId,
        data: {
          agreementId: id,
          planName: plan.name,
          propertyId: project.propertyId,
          priceCents: agreement.priceCents,
          currency: agreement.currency,
          invoiceId,
        },
      });
      await this.projects.advanceStageInTx(tx, projectId, 'in_service');

      return this.toDtoInTx(tx, agreement);
    });
  }

  async update(id: string, input: UpdateServiceAgreementDto): Promise<ServiceAgreementDto> {
    return this.db.tenant(async (tx) => {
      const before = await this.requireActiveInTx(tx, id);

      if (before.version !== input.version) {
        throw AppError.versionConflict('service agreement', await this.toDtoInTx(tx, before));
      }

      const [after] = await tx
        .update(serviceAgreements)
        .set({
          ...(input.autoRenew !== undefined ? { autoRenew: input.autoRenew } : {}),
          ...(input.nextVisitDueOn !== undefined ? { nextVisitDueOn: input.nextVisitDueOn } : {}),
          ...(input.priceCents !== undefined ? { priceCents: input.priceCents } : {}),
          ...(input.notes !== undefined ? { notes: input.notes } : {}),
          ...this.touched(),
        })
        .where(eq(serviceAgreements.id, id))
        .returning();

      await this.audit.record(tx, {
        action: 'service_agreement.updated',
        targetType: 'service_agreement',
        targetId: id,
        projectId: before.projectId,
        before: pickAudited(before),
        after: pickAudited(after!),
      });

      return this.toDtoInTx(tx, after!);
    });
  }

  /** Stops the agreement now; its open maintenance visits are cancelled with it. */
  async cancel(id: string, input: CancelServiceAgreementDto): Promise<ServiceAgreementDto> {
    return this.db.tenant(async (tx) => {
      const before = await this.requireActiveInTx(tx, id);
      const after = await this.endInTx(tx, before, 'cancelled', input.reason ?? null);

      return this.toDtoInTx(tx, after);
    });
  }

  /**
   * Opens the agreement's next maintenance visit now (the worker opens it by itself a few weeks
   * before it is due). 409 `visit_already_open` if one is open.
   */
  async openVisit(id: string, input: OpenMaintenanceVisitDto): Promise<ServiceVisitDto> {
    return this.db.tenant(async (tx) => {
      const agreement = await this.requireActiveInTx(tx, id);
      const visit = await this.visits.createInTx(tx, {
        id: input.id,
        kind: 'maintenance',
        projectId: agreement.projectId,
        agreementId: agreement.id,
        title: `Maintenance visit: ${agreement.planName}`,
        dueOn: agreement.nextVisitDueOn ?? undefined,
        notes: input.notes,
      });

      return this.visits.toDtoInTx(tx, visit);
    });
  }

  // ---- For the worker ----

  /**
   * At the end of a term: starts the next one (drafting its invoice) when the agreement renews,
   * else lets it expire. Safe to run twice: a term already rolled over is left alone.
   */
  async rollOverInTx(
    tx: Tx,
    id: string,
    endedTermEndsOn: string,
  ): Promise<{ renewed: boolean; expired: boolean }> {
    const [agreement] = await tx
      .select()
      .from(serviceAgreements)
      .where(eq(serviceAgreements.id, id))
      .for('update');

    if (!agreement || agreement.status !== 'active' || agreement.termEndsOn !== endedTermEndsOn) {
      return { renewed: false, expired: false };
    }

    if (!agreement.autoRenew) {
      await this.endInTx(tx, agreement, 'expired', 'The term ended without renewal');

      return { renewed: false, expired: true };
    }

    const settings = await this.settings.getInTx(tx);
    const startsOn = addDays(agreement.termEndsOn, 1);
    const next = {
      ...agreement,
      term: agreement.term + 1,
      termStartsOn: startsOn,
      termEndsOn: termEndsOn(startsOn, agreement.termMonths),
    };
    const invoiceId = await this.draftTermInvoiceInTx(tx, next, settings);
    const [after] = await tx
      .update(serviceAgreements)
      .set({
        term: next.term,
        termStartsOn: next.termStartsOn,
        termEndsOn: next.termEndsOn,
        invoiceId,
        ...this.touched(),
      })
      .where(eq(serviceAgreements.id, id))
      .returning();
    const client = (await this.customers.clientSummaries(tx, [agreement.propertyId])).get(
      agreement.propertyId,
    );

    await this.audit.record(tx, {
      action: 'service_agreement.renewed',
      targetType: 'service_agreement',
      targetId: id,
      projectId: agreement.projectId,
      before: pickAudited(agreement),
      after: pickAudited(after!),
      metadata: { invoiceId },
    });
    await this.events.publish(tx, {
      type: 'service_agreement.renewed',
      projectId: agreement.projectId,
      data: {
        agreementId: id,
        planName: agreement.planName,
        term: next.term,
        termEndsOn: next.termEndsOn,
        invoiceId,
        clientName: client?.name ?? null,
        soldBy: agreement.createdBy,
      },
    });

    return { renewed: true, expired: false };
  }

  // ---- Reading ----

  async list(query: ServiceAgreementQueryDto): Promise<ServiceAgreementDto[]> {
    return this.db.tenant(async (tx) => {
      const filters: SQL[] = [eq(serviceAgreements.status, query.status ?? 'active')];

      if (query.propertyId) {
        filters.push(eq(serviceAgreements.propertyId, query.propertyId));
      }

      const rows = await tx
        .select()
        .from(serviceAgreements)
        .where(and(...filters))
        .orderBy(sql`${serviceAgreements.nextVisitDueOn} ASC NULLS LAST`, asc(serviceAgreements.id))
        .limit(MAX_LIST);

      return this.toDtosInTx(tx, rows);
    });
  }

  async get(id: string): Promise<ServiceAgreementDto> {
    return this.db.tenant(async (tx) => this.toDtoInTx(tx, await this.requireInTx(tx, id)));
  }

  async requireInTx(tx: Tx, id: string, forUpdate = false): Promise<ServiceAgreementRow> {
    const query = tx.select().from(serviceAgreements).where(eq(serviceAgreements.id, id));
    const [row] = forUpdate ? await query.for('update') : await query;

    if (!row) {
      throw AppError.notFound('service_agreement');
    }

    return row;
  }

  async toDtoInTx(tx: Tx, row: ServiceAgreementRow): Promise<ServiceAgreementDto> {
    return (await this.toDtosInTx(tx, [row]))[0]!;
  }

  // ---- Internals ----

  private async requireActiveInTx(tx: Tx, id: string): Promise<ServiceAgreementRow> {
    const row = await this.requireInTx(tx, id, true);

    if (row.status !== 'active') {
      throw AppError.conflict('agreement_ended', `This agreement is ${row.status}`);
    }

    return row;
  }

  private async endInTx(
    tx: Tx,
    before: ServiceAgreementRow,
    status: 'cancelled' | 'expired',
    reason: string | null,
  ): Promise<ServiceAgreementRow> {
    const [after] = await tx
      .update(serviceAgreements)
      .set({ status, endedAt: new Date(), endReason: reason, ...this.touched() })
      .where(eq(serviceAgreements.id, before.id))
      .returning();

    for (const visit of await this.visits.openForAgreementInTx(tx, before.id)) {
      await this.visits.cancelInTx(tx, visit, `Service plan ${status}`);
    }

    const client = (await this.customers.clientSummaries(tx, [before.propertyId])).get(
      before.propertyId,
    );

    await this.audit.record(tx, {
      action: `service_agreement.${status}`,
      targetType: 'service_agreement',
      targetId: before.id,
      projectId: before.projectId,
      before: pickAudited(before),
      after: pickAudited(after!),
    });
    await this.events.publish(tx, {
      type: 'service_agreement.ended',
      projectId: before.projectId,
      data: {
        agreementId: before.id,
        planName: before.planName,
        status,
        reason,
        clientName: client?.name ?? null,
        soldBy: before.createdBy,
      },
    });

    return after!;
  }

  /** The invoice for one term, due when the term starts. Labor tax applies if the company taxes labor. */
  private async draftTermInvoiceInTx(
    tx: Tx,
    agreement: Pick<
      ServiceAgreementRow,
      'projectId' | 'planName' | 'priceCents' | 'term' | 'termStartsOn' | 'termEndsOn'
    > & { visitsPerYear: number },
    settings: EffectiveSettings,
  ): Promise<string> {
    const invoice = await this.invoices.draftInTx(tx, agreement.projectId, {
      title: `Service plan: ${agreement.planName} (${agreement.termStartsOn} to ${agreement.termEndsOn})`,
      lines: [
        {
          description: `${agreement.planName}: ${agreement.visitsPerYear} maintenance ${
            agreement.visitsPerYear === 1 ? 'visit' : 'visits'
          } a year, term ${agreement.term}`,
          quantity: 1,
          unitPriceCents: agreement.priceCents,
        },
      ],
      taxRatePercent: settings.taxLabor ? settings.taxRatePercent : 0,
      dueOn: agreement.termStartsOn,
    });

    return invoice.id;
  }

  private async toDtosInTx(tx: Tx, rows: ServiceAgreementRow[]): Promise<ServiceAgreementDto[]> {
    const clients = await this.customers.clientSummaries(
      tx,
      rows.map((row) => row.propertyId),
    );

    return rows.map((row) => ({
      id: row.id,
      propertyId: row.propertyId,
      projectId: row.projectId,
      client: clients.get(row.propertyId) ?? null,
      planId: row.planId,
      planName: row.planName,
      visitsPerYear: row.visitsPerYear,
      priceCents: row.priceCents,
      currency: row.currency,
      termMonths: row.termMonths,
      checklist: row.checklist,
      status: row.status,
      startsOn: row.startsOn,
      term: row.term,
      termStartsOn: row.termStartsOn,
      termEndsOn: row.termEndsOn,
      autoRenew: row.autoRenew,
      nextVisitDueOn: row.nextVisitDueOn,
      invoiceId: row.invoiceId,
      notes: row.notes,
      endedAt: row.endedAt,
      endReason: row.endReason,
      createdAt: row.createdAt,
      version: row.version,
    }));
  }

  private touched() {
    return {
      updatedAt: new Date(),
      updatedBy: this.context.actor?.userId ?? null,
      version: sql`${serviceAgreements.version} + 1`,
    };
  }
}

function pickAudited(row: ServiceAgreementRow): Record<string, unknown> {
  return {
    planName: row.planName,
    priceCents: row.priceCents,
    status: row.status,
    term: row.term,
    termStartsOn: row.termStartsOn,
    termEndsOn: row.termEndsOn,
    autoRenew: row.autoRenew,
    nextVisitDueOn: row.nextVisitDueOn,
    invoiceId: row.invoiceId,
    notes: row.notes,
    endReason: row.endReason,
  };
}
