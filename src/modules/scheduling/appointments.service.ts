import { HttpStatus, Injectable } from '@nestjs/common';
import { and, asc, eq, gt, inArray, lt, ne, sql, type SQL } from 'drizzle-orm';

import { AppError } from '../../common/errors/app-error.js';
import { newId } from '../../common/ids.js';
import { RequestContext } from '../../common/request-context.js';
import { DatabaseService, type Tx } from '../../database/database.service.js';
import {
  appointmentAssignees,
  appointments,
  companyMemberships,
} from '../../database/schema/index.js';
import { AuditService } from '../audit/audit.service.js';
import { CompaniesService } from '../companies/companies.service.js';
import { PropertiesService } from '../customers/properties.service.js';
import { DomainEventsService } from '../jobs/events/domain-events.service.js';
import { LeadsService } from '../leads/leads.service.js';
import { ProjectsService } from '../projects/projects.service.js';
import {
  AppointmentClients,
  type AppointmentParty,
  type AppointmentRow,
} from './appointment-clients.js';
import type {
  AppointmentDto,
  AppointmentListDto,
  AppointmentQueryDto,
  BusyQueryDto,
  CancelAppointmentDto,
  CreateAppointmentDto,
  MemberBusyDto,
  ScheduleConflictDto,
  UpdateAppointmentDto,
} from './appointments.dto.js';
import { TEAM_WORDS } from './compose-appointment-message.js';

const DAY_MS = 24 * 3600 * 1000;
const MAX_LIST_RANGE_DAYS = 93;
const MAX_BUSY_RANGE_DAYS = 31;
const MAX_LIST_ITEMS = 1000;
const DEFAULT_REMINDER_MINUTES = 1440;

/** Fields recorded in the audit log. */
const AUDITED = [
  'type',
  'status',
  'title',
  'startsAt',
  'endsAt',
  'leadId',
  'propertyId',
  'projectId',
  'location',
  'notifyClient',
  'reminderMinutes',
  'cancelReason',
] as const;

/**
 * The team calendar: appointments at clients' places, who is going, and a check that nobody is
 * booked in two places at once. Clients are told by text or email when asked to.
 */
@Injectable()
export class AppointmentsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly context: RequestContext,
    private readonly events: DomainEventsService,
    private readonly companies: CompaniesService,
    private readonly properties: PropertiesService,
    private readonly projects: ProjectsService,
    private readonly leads: LeadsService,
    private readonly clients: AppointmentClients,
  ) {}

  async create(input: CreateAppointmentDto): Promise<AppointmentDto> {
    return this.db.tenant(async (tx) => this.toDto(tx, await this.createInTx(tx, input)));
  }

  /**
   * For install jobs and handovers: books an appointment in the caller's transaction, with the
   * same checks, audit, event and client message as `create`.
   */
  async createInTx(tx: Tx, input: CreateAppointmentDto): Promise<AppointmentRow> {
    const { companyId } = this.context.requireTenant();
    const actor = this.context.requireActor();
    const id = input.id ?? newId();
    const assigneeIds = [...new Set(input.assigneeIds ?? [actor.userId])];

    assertTimes(input.startsAt, input.endsAt);

    const [existing] = await tx.select().from(appointments).where(eq(appointments.id, id));

    if (existing) {
      // A retried offline booking: return what the first request made.
      return existing;
    }

    const links = await this.resolveLinks(tx, input);

    await this.companies.requireActiveMembersInTx(tx, assigneeIds);
    await this.assertFree(tx, assigneeIds, input.startsAt, input.endsAt, null, input.allowOverlap);

    const notifyClient = input.notifyClient ?? true;
    const reminderMinutes =
      input.reminderMinutes === undefined ? DEFAULT_REMINDER_MINUTES : input.reminderMinutes;
    const draft = {
      id,
      companyId,
      type: input.type,
      title: input.title ?? '',
      startsAt: input.startsAt,
      endsAt: input.endsAt,
      ...links,
      location: input.location ?? null,
      notes: input.notes ?? null,
      notifyClient,
      reminderMinutes,
      reminderDueAt: reminderDue(notifyClient, reminderMinutes, input.startsAt),
      createdBy: actor.userId,
      updatedBy: actor.userId,
    };

    if (!input.title) {
      draft.title = await this.defaultTitle(tx, draft as AppointmentRow);
    }

    const [created] = await tx
      .insert(appointments)
      .values(draft)
      .onConflictDoNothing({ target: appointments.id })
      .returning();

    if (!created) {
      throw AppError.conflict('id_conflict', 'This id is already used. Generate a new one.');
    }

    await this.setAssignees(tx, id, assigneeIds);
    await this.audit.record(tx, {
      action: 'appointment.created',
      targetType: 'appointment',
      targetId: id,
      projectId: created.projectId,
      after: { ...pickAudited(created), assigneeIds },
    });
    await this.events.publish(tx, {
      type: 'appointment.scheduled',
      projectId: created.projectId,
      data: {
        appointmentId: id,
        type: created.type,
        startsAt: created.startsAt.toISOString(),
        endsAt: created.endsAt.toISOString(),
        assigneeIds,
        leadId: created.leadId,
      },
    });

    if (created.leadId) {
      await this.leads.markBookedInTx(tx, created.leadId);
    }

    if (created.notifyClient && isAhead(created.startsAt)) {
      await this.clients.notifyInTx(tx, created, 'booked');
    }

    return created;
  }

  /** For install jobs and handovers: a project's appointments of one type, soonest first. */
  async forProjectInTx(
    tx: Tx,
    projectId: string,
    type: AppointmentRow['type'],
  ): Promise<AppointmentDto[]> {
    const rows = await tx
      .select()
      .from(appointments)
      .where(and(eq(appointments.projectId, projectId), eq(appointments.type, type)))
      .orderBy(asc(appointments.startsAt), asc(appointments.id));

    return this.toDtos(tx, rows);
  }

  async list(query: AppointmentQueryDto): Promise<AppointmentListDto> {
    const filters: SQL[] = [];
    const byRecord = query.leadId ?? query.projectId ?? query.propertyId;

    if (!byRecord && (!query.from || !query.to)) {
      throw AppError.badRequest(
        'range_required',
        'Send from and to, or filter by leadId, projectId or propertyId',
      );
    }

    if (query.from && query.to) {
      assertRange(query.from, query.to, MAX_LIST_RANGE_DAYS);
    }

    if (query.from) {
      filters.push(gt(appointments.endsAt, query.from));
    }

    if (query.to) {
      filters.push(lt(appointments.startsAt, query.to));
    }

    if (query.leadId) {
      filters.push(eq(appointments.leadId, query.leadId));
    }

    if (query.projectId) {
      filters.push(eq(appointments.projectId, query.projectId));
    }

    if (query.propertyId) {
      filters.push(eq(appointments.propertyId, query.propertyId));
    }

    if (query.status) {
      filters.push(eq(appointments.status, query.status));
    }

    if (query.type) {
      filters.push(eq(appointments.type, query.type));
    }

    if (query.assigneeId) {
      filters.push(
        sql`EXISTS (SELECT 1 FROM ${appointmentAssignees}
          WHERE ${appointmentAssignees.appointmentId} = ${appointments.id}
            AND ${appointmentAssignees.userId} = ${query.assigneeId})`,
      );
    }

    return this.db.tenant(async (tx) => {
      const rows = await tx
        .select()
        .from(appointments)
        .where(and(...filters))
        .orderBy(asc(appointments.startsAt), asc(appointments.id))
        .limit(MAX_LIST_ITEMS);

      return { items: await this.toDtos(tx, rows) };
    });
  }

  async get(id: string): Promise<AppointmentDto> {
    return this.db.tenant(async (tx) => this.toDto(tx, await this.requireRow(tx, id)));
  }

  async update(id: string, input: UpdateAppointmentDto): Promise<AppointmentDto> {
    const actor = this.context.requireActor();

    return this.db.tenant(async (tx) => {
      const before = await this.requireRow(tx, id, true);

      if (before.version !== input.version) {
        throw AppError.versionConflict('appointment', await this.toDto(tx, before));
      }

      if (before.status === 'cancelled') {
        throw AppError.conflict(
          'appointment_cancelled',
          'This appointment was cancelled. Book a new one instead.',
        );
      }

      const startsAt = input.startsAt ?? before.startsAt;
      const endsAt = input.endsAt ?? before.endsAt;
      const moved =
        startsAt.getTime() !== before.startsAt.getTime() ||
        endsAt.getTime() !== before.endsAt.getTime();
      const beforeAssignees = await this.assigneesOf(tx, [id]);
      const assigneeIds = input.assigneeIds
        ? [...new Set(input.assigneeIds)]
        : (beforeAssignees.get(id) ?? []);
      const status = input.status ?? before.status;

      assertTimes(startsAt, endsAt);

      if (input.assigneeIds) {
        await this.companies.requireActiveMembersInTx(tx, assigneeIds);
      }

      if (status === 'scheduled' && (moved || input.assigneeIds || before.status !== status)) {
        await this.assertFree(tx, assigneeIds, startsAt, endsAt, id, input.allowOverlap);
      }

      let projectId = before.projectId;

      if (input.projectId !== undefined && input.projectId !== before.projectId) {
        projectId = input.projectId;

        if (projectId) {
          const project = await this.projects.requireInTx(tx, projectId);

          if (before.propertyId && project.propertyId && project.propertyId !== before.propertyId) {
            throw propertyMismatch();
          }
        }
      }

      const notifyClient = input.notifyClient ?? before.notifyClient;
      const reminderMinutes =
        input.reminderMinutes === undefined ? before.reminderMinutes : input.reminderMinutes;
      const reminderChanged =
        moved || notifyClient !== before.notifyClient || reminderMinutes !== before.reminderMinutes;
      const [after] = await tx
        .update(appointments)
        .set({
          ...(input.type && { type: input.type }),
          ...(input.title && { title: input.title }),
          ...(input.location !== undefined && { location: input.location }),
          ...(input.notes !== undefined && { notes: input.notes }),
          startsAt,
          endsAt,
          projectId,
          status,
          notifyClient,
          reminderMinutes,
          ...(reminderChanged && {
            reminderDueAt: reminderDue(notifyClient, reminderMinutes, startsAt),
            // A new time gets its own reminder.
            ...(moved && { reminderQueuedAt: null }),
          }),
          updatedAt: new Date(),
          updatedBy: actor.userId,
          version: sql`${appointments.version} + 1`,
        })
        .where(eq(appointments.id, id))
        .returning();

      if (input.assigneeIds) {
        await this.setAssignees(tx, id, assigneeIds);
      }

      await this.audit.record(tx, {
        action: moved ? 'appointment.rescheduled' : 'appointment.updated',
        targetType: 'appointment',
        targetId: id,
        projectId: after!.projectId,
        before: { ...pickAudited(before), assigneeIds: beforeAssignees.get(id) ?? [] },
        after: { ...pickAudited(after!), assigneeIds },
      });

      if (moved && after!.status === 'scheduled') {
        await this.events.publish(tx, {
          type: 'appointment.rescheduled',
          projectId: after!.projectId,
          data: {
            appointmentId: id,
            type: after!.type,
            startsAt: after!.startsAt.toISOString(),
            endsAt: after!.endsAt.toISOString(),
            previousStartsAt: before.startsAt.toISOString(),
          },
        });

        if (after!.notifyClient && isAhead(after!.startsAt)) {
          await this.clients.notifyInTx(tx, after!, 'rescheduled');
        }
      }

      if (status !== before.status && (status === 'completed' || status === 'no_show')) {
        await this.events.publish(tx, {
          type: 'appointment.completed',
          projectId: after!.projectId,
          data: { appointmentId: id, type: after!.type, outcome: status, leadId: after!.leadId },
        });
      }

      return this.toDto(tx, after!);
    });
  }

  async cancel(id: string, input: CancelAppointmentDto): Promise<AppointmentDto> {
    const actor = this.context.requireActor();

    return this.db.tenant(async (tx) => {
      const before = await this.requireRow(tx, id, true);

      if (before.version !== input.version) {
        throw AppError.versionConflict('appointment', await this.toDto(tx, before));
      }

      if (before.status === 'cancelled') {
        return this.toDto(tx, before);
      }

      const [after] = await tx
        .update(appointments)
        .set({
          status: 'cancelled',
          cancelReason: input.reason ?? null,
          updatedAt: new Date(),
          updatedBy: actor.userId,
          version: sql`${appointments.version} + 1`,
        })
        .where(eq(appointments.id, id))
        .returning();

      await this.audit.record(tx, {
        action: 'appointment.cancelled',
        targetType: 'appointment',
        targetId: id,
        projectId: after!.projectId,
        before: pickAudited(before),
        after: pickAudited(after!),
      });
      await this.events.publish(tx, {
        type: 'appointment.cancelled',
        projectId: after!.projectId,
        data: { appointmentId: id, type: after!.type, reason: after!.cancelReason },
      });

      const tell = input.notifyClient ?? before.notifyClient;

      if (tell && before.status === 'scheduled' && isAhead(before.startsAt)) {
        await this.clients.notifyInTx(tx, after!, 'cancelled');
      }

      return this.toDto(tx, after!);
    });
  }

  /** For service visits: appointments by id, as DTOs, in the order asked. */
  async dtosInTx(tx: Tx, ids: string[]): Promise<Map<string, AppointmentDto>> {
    if (ids.length === 0) {
      return new Map();
    }

    const rows = await tx.select().from(appointments).where(inArray(appointments.id, ids));

    return new Map((await this.toDtos(tx, rows)).map((dto) => [dto.id, dto]));
  }

  /** For service visits: who is booked on an appointment. */
  async assigneeIdsInTx(tx: Tx, id: string): Promise<string[]> {
    return (await this.assigneesOf(tx, [id])).get(id) ?? [];
  }

  /**
   * For service visits: marks a scheduled appointment done when the work it was for is done.
   * Does nothing to one that is not scheduled.
   */
  async markCompletedInTx(tx: Tx, id: string): Promise<boolean> {
    const before = await this.requireRow(tx, id, true);

    if (before.status !== 'scheduled') {
      return false;
    }

    const [after] = await tx
      .update(appointments)
      .set({
        status: 'completed',
        updatedAt: new Date(),
        updatedBy: this.context.actor?.userId ?? null,
        version: sql`${appointments.version} + 1`,
      })
      .where(eq(appointments.id, id))
      .returning();

    await this.audit.record(tx, {
      action: 'appointment.updated',
      targetType: 'appointment',
      targetId: id,
      projectId: after!.projectId,
      before: pickAudited(before),
      after: pickAudited(after!),
    });
    await this.events.publish(tx, {
      type: 'appointment.completed',
      projectId: after!.projectId,
      data: { appointmentId: id, type: after!.type, outcome: 'completed', leadId: after!.leadId },
    });

    return true;
  }

  /**
   * For service visits: cancels the booking of work that was called off, telling the client if
   * they were told of it. Does nothing to one that is not scheduled.
   */
  async cancelForWorkInTx(tx: Tx, id: string, reason: string): Promise<boolean> {
    const before = await this.requireRow(tx, id, true);

    if (before.status !== 'scheduled') {
      return false;
    }

    const [after] = await tx
      .update(appointments)
      .set({
        status: 'cancelled',
        cancelReason: reason,
        updatedAt: new Date(),
        updatedBy: this.context.actor?.userId ?? null,
        version: sql`${appointments.version} + 1`,
      })
      .where(eq(appointments.id, id))
      .returning();

    await this.audit.record(tx, {
      action: 'appointment.cancelled',
      targetType: 'appointment',
      targetId: id,
      projectId: after!.projectId,
      before: pickAudited(before),
      after: pickAudited(after!),
    });
    await this.events.publish(tx, {
      type: 'appointment.cancelled',
      projectId: after!.projectId,
      data: { appointmentId: id, type: after!.type, reason },
    });

    if (before.notifyClient && isAhead(before.startsAt)) {
      await this.clients.notifyInTx(tx, after!, 'cancelled');
    }

    return true;
  }

  /** When each member is already booked, to find a free slot. */
  async busy(query: BusyQueryDto): Promise<MemberBusyDto[]> {
    const { companyId } = this.context.requireTenant();

    assertRange(query.from, query.to, MAX_BUSY_RANGE_DAYS);

    return this.db.tenant(async (tx) => {
      let userIds = query.userIds;

      if (userIds) {
        await this.companies.requireActiveMembersInTx(tx, userIds);
      } else {
        const members = await tx
          .select({ userId: companyMemberships.userId })
          .from(companyMemberships)
          .where(
            and(
              eq(companyMemberships.companyId, companyId),
              eq(companyMemberships.status, 'active'),
            ),
          );

        userIds = members.map((member) => member.userId);
      }

      const rows = userIds.length
        ? await tx
            .select({ userId: appointmentAssignees.userId, appointment: appointments })
            .from(appointmentAssignees)
            .innerJoin(appointments, eq(appointments.id, appointmentAssignees.appointmentId))
            .where(
              and(
                inArray(appointmentAssignees.userId, userIds),
                eq(appointments.status, 'scheduled'),
                lt(appointments.startsAt, query.to),
                gt(appointments.endsAt, query.from),
              ),
            )
            .orderBy(asc(appointments.startsAt))
        : [];

      return userIds.map((userId) => ({
        userId,
        busy: rows
          .filter((row) => row.userId === userId)
          .map(({ appointment }) => ({
            appointmentId: appointment.id,
            type: appointment.type,
            title: appointment.title,
            startsAt: appointment.startsAt,
            endsAt: appointment.endsAt,
          })),
      }));
    });
  }

  /** For calendar feeds: a member's appointments in a window, with who and where. */
  async forMemberInTx(
    tx: Tx,
    userId: string,
    from: Date,
    to: Date,
  ): Promise<{ row: AppointmentRow; party: AppointmentParty }[]> {
    const rows = await tx
      .select({ appointment: appointments })
      .from(appointmentAssignees)
      .innerJoin(appointments, eq(appointments.id, appointmentAssignees.appointmentId))
      .where(
        and(
          eq(appointmentAssignees.userId, userId),
          lt(appointments.startsAt, to),
          gt(appointments.endsAt, from),
        ),
      )
      .orderBy(asc(appointments.startsAt))
      .limit(MAX_LIST_ITEMS);
    const list = rows.map((row) => row.appointment);
    const parties = await this.clients.resolveInTx(tx, list);

    return list.map((row) => ({ row, party: parties.get(row.id)! }));
  }

  /**
   * Nobody may be in two places at once. Locks each member's calendar for the rest of the
   * transaction (so two bookings made at the same moment can't both pass), then looks for
   * overlapping scheduled appointments. 409 `schedule_conflict` lists them.
   */
  private async assertFree(
    tx: Tx,
    userIds: string[],
    startsAt: Date,
    endsAt: Date,
    ignoreId: string | null,
    allowOverlap = false,
  ): Promise<void> {
    if (userIds.length === 0) {
      return;
    }

    const { companyId } = this.context.requireTenant();

    for (const userId of [...userIds].sort()) {
      await tx.execute(
        sql`SELECT pg_advisory_xact_lock(hashtextextended(${`schedule:${companyId}:${userId}`}, 0))`,
      );
    }

    if (allowOverlap) {
      return;
    }

    const overlapping = await tx
      .select({ userId: appointmentAssignees.userId, appointment: appointments })
      .from(appointmentAssignees)
      .innerJoin(appointments, eq(appointments.id, appointmentAssignees.appointmentId))
      .where(
        and(
          inArray(appointmentAssignees.userId, userIds),
          eq(appointments.status, 'scheduled'),
          lt(appointments.startsAt, endsAt),
          gt(appointments.endsAt, startsAt),
          ...(ignoreId ? [ne(appointments.id, ignoreId)] : []),
        ),
      )
      .orderBy(asc(appointments.startsAt));

    if (overlapping.length > 0) {
      const conflicts: ScheduleConflictDto[] = overlapping.map(({ userId, appointment }) => ({
        userId,
        appointmentId: appointment.id,
        title: appointment.title,
        startsAt: appointment.startsAt,
        endsAt: appointment.endsAt,
      }));

      throw AppError.conflict(
        'schedule_conflict',
        'A team member is already booked then. Pick another time, or send allowOverlap.',
        { conflicts },
      );
    }
  }

  /** Lead, property and project, checked against each other. */
  private async resolveLinks(
    tx: Tx,
    input: CreateAppointmentDto,
  ): Promise<Pick<AppointmentRow, 'leadId' | 'propertyId' | 'projectId'>> {
    let propertyId = input.propertyId ?? null;
    let projectId = input.projectId ?? null;

    if (input.leadId) {
      const lead = await this.leads.requireInTx(tx, input.leadId);

      // A converted lead's appointments belong with what it became.
      propertyId ??= lead.propertyId;
      projectId ??= lead.projectId;
    }

    if (projectId) {
      const project = await this.projects.requireInTx(tx, projectId);

      if (propertyId && project.propertyId && project.propertyId !== propertyId) {
        throw propertyMismatch();
      }

      propertyId ??= project.propertyId;
    }

    if (propertyId) {
      await this.properties.requireInTx(tx, propertyId);
    }

    return { leadId: input.leadId ?? null, propertyId, projectId };
  }

  private async defaultTitle(tx: Tx, draft: AppointmentRow): Promise<string> {
    const party = (await this.clients.resolveInTx(tx, [draft])).get(draft.id);
    const label = TEAM_WORDS[draft.type];

    return party?.client ? `${label}: ${party.client.name}` : label;
  }

  private async setAssignees(tx: Tx, id: string, userIds: string[]): Promise<void> {
    const { companyId } = this.context.requireTenant();

    await tx.delete(appointmentAssignees).where(eq(appointmentAssignees.appointmentId, id));

    if (userIds.length > 0) {
      await tx
        .insert(appointmentAssignees)
        .values(userIds.map((userId) => ({ companyId, appointmentId: id, userId })));
    }
  }

  private async assigneesOf(tx: Tx, ids: string[]): Promise<Map<string, string[]>> {
    const byAppointment = new Map<string, string[]>();

    if (ids.length === 0) {
      return byAppointment;
    }

    const rows = await tx
      .select()
      .from(appointmentAssignees)
      .where(inArray(appointmentAssignees.appointmentId, ids))
      .orderBy(asc(appointmentAssignees.userId));

    for (const row of rows) {
      byAppointment.set(row.appointmentId, [
        ...(byAppointment.get(row.appointmentId) ?? []),
        row.userId,
      ]);
    }

    return byAppointment;
  }

  private async toDto(tx: Tx, row: AppointmentRow): Promise<AppointmentDto> {
    return (await this.toDtos(tx, [row]))[0]!;
  }

  private async toDtos(tx: Tx, rows: AppointmentRow[]): Promise<AppointmentDto[]> {
    const assignees = await this.assigneesOf(
      tx,
      rows.map((row) => row.id),
    );
    const parties = await this.clients.resolveInTx(tx, rows);

    return rows.map((row) =>
      toAppointmentDto(row, assignees.get(row.id) ?? [], parties.get(row.id)!),
    );
  }

  private async requireRow(tx: Tx, id: string, forUpdate = false): Promise<AppointmentRow> {
    const query = tx.select().from(appointments).where(eq(appointments.id, id));
    const [row] = forUpdate ? await query.for('update') : await query;

    if (!row) {
      throw AppError.notFound('appointment');
    }

    return row;
  }
}

function assertTimes(startsAt: Date, endsAt: Date): void {
  if (endsAt.getTime() <= startsAt.getTime()) {
    throw invalidTime('endsAt must be after startsAt');
  }

  if (endsAt.getTime() - startsAt.getTime() > 7 * DAY_MS) {
    throw invalidTime('An appointment can last at most 7 days');
  }
}

function assertRange(from: Date, to: Date, maxDays: number): void {
  if (to.getTime() <= from.getTime() || to.getTime() - from.getTime() > maxDays * DAY_MS) {
    throw AppError.badRequest('range_invalid', `to must be after from, at most ${maxDays} days`);
  }
}

function invalidTime(message: string): AppError {
  return new AppError(HttpStatus.UNPROCESSABLE_ENTITY, 'appointment_time_invalid', message);
}

function propertyMismatch(): AppError {
  return new AppError(
    HttpStatus.UNPROCESSABLE_ENTITY,
    'project_property_mismatch',
    'The project is at another property',
  );
}

/** When the client reminder is due; null when there is none or it would already be late. */
export function reminderDue(
  notifyClient: boolean,
  reminderMinutes: number | null,
  startsAt: Date,
  now = new Date(),
): Date | null {
  if (!notifyClient || reminderMinutes === null) {
    return null;
  }

  const due = new Date(startsAt.getTime() - reminderMinutes * 60_000);

  // Booked inside the reminder window: the booking message already told them.
  return due.getTime() > now.getTime() ? due : null;
}

function isAhead(at: Date): boolean {
  return at.getTime() > Date.now();
}

function pickAudited(row: AppointmentRow): Record<string, unknown> {
  return Object.fromEntries(AUDITED.map((key) => [key, row[key]]));
}

export function toAppointmentDto(
  row: AppointmentRow,
  assigneeIds: string[],
  party: AppointmentParty,
): AppointmentDto {
  return {
    id: row.id,
    type: row.type,
    status: row.status,
    title: row.title,
    startsAt: row.startsAt,
    endsAt: row.endsAt,
    leadId: row.leadId,
    propertyId: row.propertyId,
    projectId: row.projectId,
    client: party.client,
    where: party.where,
    location: row.location,
    assigneeIds,
    notes: row.notes,
    notifyClient: row.notifyClient,
    reminderMinutes: row.reminderMinutes,
    reminderDueAt: row.reminderDueAt,
    reminderSentAt: row.reminderQueuedAt,
    cancelReason: row.cancelReason,
    version: row.version,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}
