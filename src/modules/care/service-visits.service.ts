import { Injectable } from '@nestjs/common';
import { and, asc, desc, eq, inArray, isNull, sql, type SQL } from 'drizzle-orm';

import { AppError } from '../../common/errors/app-error.js';
import { newId } from '../../common/ids.js';
import { RequestContext } from '../../common/request-context.js';
import { DatabaseService, type Tx } from '../../database/database.service.js';
import {
  appointmentAssignees,
  installedAssets,
  serviceAgreements,
  serviceVisitItems,
  serviceVisits,
  type ServiceVisitKind,
  type VisitAction,
  type VisitChecklistItem,
} from '../../database/schema/index.js';
import { AuditService } from '../audit/audit.service.js';
import { CompanySettingsService } from '../companies/company-settings.service.js';
import { CustomersService } from '../customers/customers.service.js';
import { DocumentsService } from '../documents/documents.service.js';
import { DomainEventsService } from '../jobs/events/domain-events.service.js';
import { ProjectsService } from '../projects/projects.service.js';
import { AppointmentsService } from '../scheduling/appointments.service.js';
import { nextVisitDue, todayIn } from './care-dates.js';
import type {
  CancelServiceVisitDto,
  CompleteServiceVisitDto,
  CreateServiceVisitDto,
  CreateVisitItemDto,
  ScheduleServiceVisitDto,
  ServiceVisitDto,
  ServiceVisitQueryDto,
  UpdateServiceVisitDto,
  UpdateVisitChecklistItemDto,
  VisitItemDto,
} from './service.dto.js';

export type ServiceVisitRow = typeof serviceVisits.$inferSelect;
type VisitItemRow = typeof serviceVisitItems.$inferSelect;

const MAX_LIST = 500;

/** Built in, for a plan without its own checklist. Placeholder until the company's standard. */
export const BUILT_IN_SERVICE_CHECKLIST = [
  'Walk the system at night with the client, if they are home',
  'Clean lenses and clear plants, mulch and soil from every fixture',
  'Re-aim fixtures that have moved, and straighten path lights',
  'Check every fixture lights; replace failed lamps',
  'Check voltage at the farthest fixture on each run',
  'Check the transformer, timer and photocell; set the clock',
  'Look for exposed or damaged cable and tidy connections',
];

const TITLES: Record<ServiceVisitKind, string> = {
  maintenance: 'Maintenance visit',
  repair: 'Repair visit',
  warranty: 'Warranty visit',
};

/**
 * Service visits after the install: maintenance visits an agreement owes, repair calls and
 * warranty work. Booked as appointments of type service_visit; the crew ticks the checklist and
 * logs what they did asset by asset; completing makes the visit report and moves the agreement's
 * next visit along. Installers see only the visits they are booked on.
 */
@Injectable()
export class ServiceVisitsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly context: RequestContext,
    private readonly events: DomainEventsService,
    private readonly projects: ProjectsService,
    private readonly customers: CustomersService,
    private readonly settings: CompanySettingsService,
    private readonly appointments: AppointmentsService,
    private readonly documents: DocumentsService,
  ) {}

  // ---- Writing ----

  async create(projectId: string, input: CreateServiceVisitDto): Promise<ServiceVisitDto> {
    return this.db.tenant(async (tx) => {
      const visit = await this.createInTx(tx, {
        id: input.id,
        kind: input.kind,
        title: input.title,
        dueOn: input.dueOn,
        notes: input.notes,
        projectId,
        agreementId: null,
      });

      return this.toDtoInTx(tx, visit);
    });
  }

  /**
   * Opens a visit for a project's property. Used by the office, and by the worker when an
   * agreement's maintenance visit comes due (then with the agreement and its checklist).
   */
  async createInTx(
    tx: Tx,
    input: CreateServiceVisitDto & { projectId: string; agreementId: string | null },
  ): Promise<ServiceVisitRow> {
    const { companyId } = this.context.requireTenant();
    const userId = this.context.actor?.userId ?? null;
    const id = input.id ?? newId();
    const [replay] = await tx.select().from(serviceVisits).where(eq(serviceVisits.id, id));

    if (replay) {
      if (replay.projectId !== input.projectId) {
        throw AppError.conflict('id_conflict', 'This id is already used. Generate a new one.');
      }

      return replay;
    }

    const project = await this.projects.requireInTx(tx, input.projectId);

    if (!project.propertyId) {
      throw AppError.conflict('property_required', 'Give the project a client property first');
    }

    let checklistTitles: string[] = [];

    if (input.agreementId) {
      const [agreement] = await tx
        .select()
        .from(serviceAgreements)
        .where(eq(serviceAgreements.id, input.agreementId));

      checklistTitles = agreement?.checklist.length
        ? agreement.checklist
        : BUILT_IN_SERVICE_CHECKLIST;
    } else if (input.kind === 'maintenance') {
      checklistTitles = BUILT_IN_SERVICE_CHECKLIST;
    }

    const checklist: VisitChecklistItem[] = checklistTitles.map((title, index) => ({
      id: String(index + 1),
      title,
      done: false,
      note: null,
    }));
    const [created] = await tx
      .insert(serviceVisits)
      .values({
        id,
        companyId,
        propertyId: project.propertyId,
        projectId: input.projectId,
        agreementId: input.agreementId,
        kind: input.kind,
        title: input.title ?? TITLES[input.kind],
        dueOn: input.dueOn ?? null,
        checklist,
        notes: input.notes ?? null,
        createdBy: userId,
        updatedBy: userId,
      })
      .onConflictDoNothing()
      .returning();

    if (!created) {
      throw AppError.conflict(
        'visit_already_open',
        'This service plan already has an open maintenance visit',
      );
    }

    await this.audit.record(tx, {
      action: 'service_visit.created',
      targetType: 'service_visit',
      targetId: id,
      projectId: input.projectId,
      after: {
        kind: created.kind,
        title: created.title,
        dueOn: created.dueOn,
        agreementId: created.agreementId,
      },
    });

    return created;
  }

  async update(id: string, input: UpdateServiceVisitDto): Promise<ServiceVisitDto> {
    return this.db.tenant(async (tx) => {
      const before = await this.requireOpenInTx(tx, id);

      if (before.version !== input.version) {
        throw AppError.versionConflict('service visit', await this.toDtoInTx(tx, before));
      }

      const [after] = await tx
        .update(serviceVisits)
        .set({
          ...(input.title !== undefined ? { title: input.title } : {}),
          ...(input.dueOn !== undefined ? { dueOn: input.dueOn } : {}),
          ...(input.notes !== undefined ? { notes: input.notes } : {}),
          ...(input.summary !== undefined ? { summary: input.summary } : {}),
          ...this.touched(),
        })
        .where(eq(serviceVisits.id, id))
        .returning();

      await this.audit.record(tx, {
        action: 'service_visit.updated',
        targetType: 'service_visit',
        targetId: id,
        projectId: before.projectId,
        before: pickAudited(before),
        after: pickAudited(after!),
      });

      return this.toDtoInTx(tx, after!);
    });
  }

  /** Books the visit on the team calendar (an appointment of type service_visit). */
  async schedule(id: string, input: ScheduleServiceVisitDto): Promise<ServiceVisitDto> {
    return this.db.tenant(async (tx) => {
      const visit = await this.requireOpenInTx(tx, id);

      if (visit.appointmentId) {
        const booked = (await this.appointments.dtosInTx(tx, [visit.appointmentId])).get(
          visit.appointmentId,
        );

        if (booked?.status === 'scheduled') {
          throw AppError.conflict(
            'visit_already_booked',
            'This visit is already booked. Move or cancel that appointment instead.',
            { appointmentId: visit.appointmentId },
          );
        }
      }

      const appointment = await this.appointments.createInTx(tx, {
        id: input.id,
        type: 'service_visit',
        title: visit.title,
        startsAt: input.startsAt,
        endsAt: input.endsAt,
        projectId: visit.projectId,
        assigneeIds: input.assigneeIds,
        notes: visit.notes ?? undefined,
        notifyClient: input.notifyClient,
        allowOverlap: input.allowOverlap,
      });
      const [after] = await tx
        .update(serviceVisits)
        .set({ appointmentId: appointment.id, ...this.touched() })
        .where(eq(serviceVisits.id, id))
        .returning();

      await this.audit.record(tx, {
        action: 'service_visit.scheduled',
        targetType: 'service_visit',
        targetId: id,
        projectId: visit.projectId,
        metadata: { appointmentId: appointment.id, startsAt: appointment.startsAt },
      });

      return this.toDtoInTx(tx, after!);
    });
  }

  async updateChecklistItem(
    id: string,
    itemId: string,
    input: UpdateVisitChecklistItemDto,
  ): Promise<ServiceVisitDto> {
    return this.db.tenant(async (tx) => {
      const visit = await this.requireOpenInTx(tx, id);
      const item = visit.checklist.find((step) => step.id === itemId);

      if (!item) {
        throw AppError.notFound('checklist_item');
      }

      const checklist = visit.checklist.map((step) =>
        step.id === itemId
          ? {
              ...step,
              ...(input.done !== undefined ? { done: input.done } : {}),
              ...(input.note !== undefined ? { note: input.note } : {}),
            }
          : step,
      );
      const [after] = await tx
        .update(serviceVisits)
        .set({ checklist, ...this.touched() })
        .where(eq(serviceVisits.id, id))
        .returning();

      await this.audit.record(tx, {
        action: 'service_visit.checklist_updated',
        targetType: 'service_visit',
        targetId: id,
        projectId: visit.projectId,
        before: { itemId, done: item.done, note: item.note },
        after: { itemId, done: input.done ?? item.done, note: input.note ?? item.note },
      });

      return this.toDtoInTx(tx, after!);
    });
  }

  /** Logs what the crew did to one asset, or to the system as a whole. */
  async addItem(id: string, input: CreateVisitItemDto): Promise<ServiceVisitDto> {
    return this.db.tenant(async (tx) => {
      const visit = await this.requireOpenInTx(tx, id);

      if (input.assetId) {
        const [asset] = await tx
          .select({ propertyId: installedAssets.propertyId })
          .from(installedAssets)
          .where(eq(installedAssets.id, input.assetId));

        if (!asset) {
          throw AppError.notFound('asset');
        }

        if (asset.propertyId !== visit.propertyId) {
          throw AppError.conflict('asset_wrong_property', 'That asset is at another property');
        }
      }

      await this.logItemInTx(tx, visit, {
        id: input.id,
        assetId: input.assetId ?? null,
        action: input.action,
        notes: input.notes ?? null,
      });

      return this.toDtoInTx(tx, await this.touch(tx, visit));
    });
  }

  /**
   * Finishes the visit: makes the visit report, marks the booking done and, for a maintenance
   * visit, moves the agreement's next visit along. Publishes service_visit.completed.
   */
  async complete(id: string, input: CompleteServiceVisitDto): Promise<ServiceVisitDto> {
    const actor = this.context.requireActor();

    return this.db.tenant(async (tx) => {
      const visit = await this.requireOpenInTx(tx, id);

      if (visit.version !== input.version) {
        throw AppError.versionConflict('service visit', await this.toDtoInTx(tx, visit));
      }

      const project = await this.projects.requireInTx(tx, visit.projectId);
      const client = (await this.customers.clientSummaries(tx, [visit.propertyId])).get(
        visit.propertyId,
      );
      const { document } = await this.documents.createInTx(tx, {
        projectId: visit.projectId,
        customerId: client?.customerId ?? null,
        kind: 'service_report',
        title: `${visit.title}: ${project.name}`,
      });
      const [after] = await tx
        .update(serviceVisits)
        .set({
          status: 'completed',
          completedAt: new Date(),
          completedBy: actor.userId,
          documentId: document.id,
          sendReport: input.sendReport ?? true,
          ...(input.summary !== undefined ? { summary: input.summary } : {}),
          ...this.touched(),
        })
        .where(eq(serviceVisits.id, id))
        .returning();

      if (visit.appointmentId) {
        await this.appointments.markCompletedInTx(tx, visit.appointmentId);
      }

      let nextDueOn: string | null = null;

      if (visit.agreementId && visit.kind === 'maintenance') {
        nextDueOn = await this.advanceAgreementInTx(tx, visit);
      }

      await this.audit.record(tx, {
        action: 'service_visit.completed',
        targetType: 'service_visit',
        targetId: id,
        projectId: visit.projectId,
        before: pickAudited(visit),
        after: pickAudited(after!),
        metadata: { documentId: document.id, nextVisitDueOn: nextDueOn },
      });
      await this.events.publish(tx, {
        type: 'service_visit.completed',
        projectId: visit.projectId,
        data: {
          visitId: id,
          kind: visit.kind,
          agreementId: visit.agreementId,
          documentId: document.id,
          nextVisitDueOn: nextDueOn,
          completedBy: actor.userId,
        },
      });

      return this.toDtoInTx(tx, after!);
    });
  }

  /** Cancels an open visit, and its booking (telling the client if they were told of it). */
  async cancel(id: string, input: CancelServiceVisitDto): Promise<ServiceVisitDto> {
    return this.db.tenant(async (tx) => {
      const visit = await this.requireOpenInTx(tx, id);

      return this.toDtoInTx(tx, await this.cancelInTx(tx, visit, input.reason ?? null));
    });
  }

  /** For agreements too: cancels an open visit and its booking. */
  async cancelInTx(
    tx: Tx,
    visit: ServiceVisitRow,
    reason: string | null,
  ): Promise<ServiceVisitRow> {
    const [after] = await tx
      .update(serviceVisits)
      .set({ status: 'cancelled', cancelReason: reason, ...this.touched() })
      .where(eq(serviceVisits.id, visit.id))
      .returning();

    if (visit.appointmentId) {
      await this.appointments.cancelForWorkInTx(
        tx,
        visit.appointmentId,
        reason ?? 'Visit cancelled',
      );
    }

    await this.audit.record(tx, {
      action: 'service_visit.cancelled',
      targetType: 'service_visit',
      targetId: visit.id,
      projectId: visit.projectId,
      before: pickAudited(visit),
      after: pickAudited(after!),
    });

    return after!;
  }

  /** Open visits of an agreement, locked: to cancel them with it. */
  async openForAgreementInTx(tx: Tx, agreementId: string): Promise<ServiceVisitRow[]> {
    return tx
      .select()
      .from(serviceVisits)
      .where(and(eq(serviceVisits.agreementId, agreementId), eq(serviceVisits.status, 'open')))
      .for('update');
  }

  // ---- For the asset register ----

  /**
   * A visit the crew can record work on, at the given property. Throws 404, 403 `not_booked`
   * (installers), 409 `visit_closed` or 409 `visit_wrong_property`.
   */
  async requireWorkableInTx(tx: Tx, id: string, propertyId: string): Promise<ServiceVisitRow> {
    const visit = await this.requireOpenInTx(tx, id);

    if (visit.propertyId !== propertyId) {
      throw AppError.conflict('visit_wrong_property', 'That visit is for another property');
    }

    return visit;
  }

  /** Writes one line of the visit's work log. Repeating a client-made id changes nothing. */
  async logItemInTx(
    tx: Tx,
    visit: ServiceVisitRow,
    item: { id?: string; assetId: string | null; action: VisitAction; notes: string | null },
  ): Promise<void> {
    const userId = this.context.actor?.userId ?? null;
    const id = item.id ?? newId();
    const [created] = await tx
      .insert(serviceVisitItems)
      .values({
        id,
        companyId: visit.companyId,
        visitId: visit.id,
        assetId: item.assetId,
        action: item.action,
        notes: item.notes,
        createdBy: userId,
        updatedBy: userId,
      })
      .onConflictDoNothing()
      .returning();

    if (!created) {
      const [existing] = await tx
        .select({ visitId: serviceVisitItems.visitId })
        .from(serviceVisitItems)
        .where(eq(serviceVisitItems.id, id));

      if (existing?.visitId !== visit.id) {
        throw AppError.conflict('id_conflict', 'This id is already used. Generate a new one.');
      }

      return;
    }

    await this.audit.record(tx, {
      action: 'service_visit.item_logged',
      targetType: 'service_visit',
      targetId: visit.id,
      projectId: visit.projectId,
      after: { itemId: id, assetId: item.assetId, action: item.action, notes: item.notes },
    });
  }

  // ---- Reading ----

  async get(id: string): Promise<ServiceVisitDto> {
    return this.db.tenant(async (tx) => {
      const visit = await this.requireInTx(tx, id);

      await this.requireAccessInTx(tx, visit);

      return this.toDtoInTx(tx, visit);
    });
  }

  async list(query: ServiceVisitQueryDto): Promise<ServiceVisitDto[]> {
    const { role } = this.context.requireTenant();
    const userId = this.context.requireActor().userId;

    return this.db.tenant(async (tx) => {
      const filters: SQL[] = [eq(serviceVisits.status, query.status ?? 'open')];

      if (query.propertyId) {
        filters.push(eq(serviceVisits.propertyId, query.propertyId));
      }

      if (query.unbooked) {
        filters.push(isNull(serviceVisits.appointmentId));
      }

      // Installers only ever see the visits they are booked on.
      if (query.mine || role === 'installer') {
        filters.push(
          inArray(
            serviceVisits.appointmentId,
            tx
              .select({ id: appointmentAssignees.appointmentId })
              .from(appointmentAssignees)
              .where(eq(appointmentAssignees.userId, userId)),
          ),
        );
      }

      const rows = await tx
        .select()
        .from(serviceVisits)
        .where(and(...filters))
        .orderBy(
          sql`${serviceVisits.dueOn} ASC NULLS LAST`,
          desc(serviceVisits.createdAt),
          asc(serviceVisits.id),
        )
        .limit(MAX_LIST);

      return this.toDtosInTx(tx, rows);
    });
  }

  async requireInTx(tx: Tx, id: string, forUpdate = false): Promise<ServiceVisitRow> {
    const query = tx.select().from(serviceVisits).where(eq(serviceVisits.id, id));
    const [row] = forUpdate ? await query.for('update') : await query;

    if (!row) {
      throw AppError.notFound('service_visit');
    }

    return row;
  }

  async itemsOf(tx: Tx, visitId: string): Promise<VisitItemRow[]> {
    return tx
      .select()
      .from(serviceVisitItems)
      .where(eq(serviceVisitItems.visitId, visitId))
      .orderBy(asc(serviceVisitItems.createdAt), asc(serviceVisitItems.id));
  }

  /** Items of a visit with the asset each is about, for the report and the DTO. */
  async itemDtosInTx(tx: Tx, visitId: string): Promise<VisitItemDto[]> {
    const items = await this.itemsOf(tx, visitId);
    const assetIds = items.map((item) => item.assetId).filter((value) => value !== null);
    const assets = assetIds.length
      ? new Map(
          (
            await tx
              .select({
                id: installedAssets.id,
                name: installedAssets.name,
                label: installedAssets.label,
              })
              .from(installedAssets)
              .where(inArray(installedAssets.id, assetIds))
          ).map((row) => [row.id, row]),
        )
      : new Map<string, { name: string; label: string | null }>();

    return items.map((item) => ({
      id: item.id,
      assetId: item.assetId,
      assetName: item.assetId ? (assets.get(item.assetId)?.name ?? null) : null,
      assetLabel: item.assetId ? (assets.get(item.assetId)?.label ?? null) : null,
      action: item.action,
      notes: item.notes,
      createdAt: item.createdAt,
    }));
  }

  async toDtoInTx(tx: Tx, row: ServiceVisitRow): Promise<ServiceVisitDto> {
    return (await this.toDtosInTx(tx, [row]))[0]!;
  }

  // ---- Internals ----

  /** Moves the agreement's next maintenance visit along from this one. Returns the new date. */
  private async advanceAgreementInTx(tx: Tx, visit: ServiceVisitRow): Promise<string | null> {
    const [agreement] = await tx
      .select()
      .from(serviceAgreements)
      .where(eq(serviceAgreements.id, visit.agreementId!))
      .for('update');

    if (!agreement || agreement.status !== 'active') {
      return null;
    }

    const settings = await this.settings.getInTx(tx);
    const next = nextVisitDue(
      visit.dueOn ?? agreement.nextVisitDueOn,
      todayIn(settings.timezone),
      agreement.visitsPerYear,
    );

    await tx
      .update(serviceAgreements)
      .set({
        nextVisitDueOn: next,
        updatedAt: new Date(),
        updatedBy: this.context.actor?.userId ?? null,
        version: sql`${serviceAgreements.version} + 1`,
      })
      .where(eq(serviceAgreements.id, agreement.id));
    await this.audit.record(tx, {
      action: 'service_agreement.updated',
      targetType: 'service_agreement',
      targetId: agreement.id,
      projectId: agreement.projectId,
      before: { nextVisitDueOn: agreement.nextVisitDueOn },
      after: { nextVisitDueOn: next },
      metadata: { visitId: visit.id },
    });

    return next;
  }

  /** An open visit, locked, that the caller may work on. */
  private async requireOpenInTx(tx: Tx, id: string): Promise<ServiceVisitRow> {
    const visit = await this.requireInTx(tx, id, true);

    await this.requireAccessInTx(tx, visit);

    if (visit.status !== 'open') {
      throw AppError.conflict('visit_closed', `This visit is ${visit.status}`);
    }

    return visit;
  }

  /** Installers only see and work visits they are booked on. */
  private async requireAccessInTx(tx: Tx, visit: ServiceVisitRow): Promise<void> {
    const { role } = this.context.requireTenant();

    if (role !== 'installer') {
      return;
    }

    const userId = this.context.requireActor().userId;
    const assignees = visit.appointmentId
      ? await this.appointments.assigneeIdsInTx(tx, visit.appointmentId)
      : [];

    if (!assignees.includes(userId)) {
      throw AppError.forbidden('not_booked', 'You are not booked on this visit');
    }
  }

  private async toDtosInTx(tx: Tx, rows: ServiceVisitRow[]): Promise<ServiceVisitDto[]> {
    const clients = await this.customers.clientSummaries(
      tx,
      rows.map((row) => row.propertyId),
    );
    const bookings = await this.appointments.dtosInTx(
      tx,
      rows.map((row) => row.appointmentId).filter((value) => value !== null),
    );

    return Promise.all(
      rows.map(async (row) => ({
        id: row.id,
        propertyId: row.propertyId,
        projectId: row.projectId,
        agreementId: row.agreementId,
        client: clients.get(row.propertyId) ?? null,
        kind: row.kind,
        status: row.status,
        title: row.title,
        dueOn: row.dueOn,
        appointment: row.appointmentId ? (bookings.get(row.appointmentId) ?? null) : null,
        checklist: row.checklist,
        items: await this.itemDtosInTx(tx, row.id),
        notes: row.notes,
        summary: row.summary,
        completedAt: row.completedAt,
        cancelReason: row.cancelReason,
        documentId: row.documentId,
        sendReport: row.sendReport,
        reportSentAt: row.reportSentAt,
        createdAt: row.createdAt,
        version: row.version,
      })),
    );
  }

  private async touch(tx: Tx, visit: ServiceVisitRow): Promise<ServiceVisitRow> {
    const [row] = await tx
      .update(serviceVisits)
      .set(this.touched())
      .where(eq(serviceVisits.id, visit.id))
      .returning();

    return row!;
  }

  private touched() {
    return {
      updatedAt: new Date(),
      updatedBy: this.context.actor?.userId ?? null,
      version: sql`${serviceVisits.version} + 1`,
    };
  }
}

function pickAudited(row: ServiceVisitRow): Record<string, unknown> {
  return {
    kind: row.kind,
    status: row.status,
    title: row.title,
    dueOn: row.dueOn,
    appointmentId: row.appointmentId,
    notes: row.notes,
    summary: row.summary,
    cancelReason: row.cancelReason,
  };
}
