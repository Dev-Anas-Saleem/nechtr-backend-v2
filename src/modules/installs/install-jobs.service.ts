import { HttpStatus, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, lt, or, sql, type SQL } from 'drizzle-orm';

import { AppError } from '../../common/errors/app-error.js';
import { decodeCursor, toPage } from '../../common/http/cursor.js';
import { newId } from '../../common/ids.js';
import { RequestContext } from '../../common/request-context.js';
import { DatabaseService, type Tx } from '../../database/database.service.js';
import {
  asBuiltChanges,
  installChecklistItems,
  installCrew,
  installJobs,
  installMaterials,
  installPhotos,
  mediaAssets,
  type CrewRole,
} from '../../database/schema/index.js';
import { AuditService } from '../audit/audit.service.js';
import { AccessoriesService } from '../catalog/accessories.service.js';
import { CatalogService } from '../catalog/catalog.service.js';
import { CompaniesService } from '../companies/companies.service.js';
import { DomainEventsService } from '../jobs/events/domain-events.service.js';
import { MediaService } from '../media/media.service.js';
import { PurchaseOrdersService } from '../orders/purchase-orders.service.js';
import { PlanItemsService } from '../plan/plan-items.service.js';
import { ProjectsService } from '../projects/projects.service.js';
import type { AppointmentDto } from '../scheduling/appointments.dto.js';
import { AppointmentsService } from '../scheduling/appointments.service.js';
import { ChecklistTemplatesService } from './checklist-templates.service.js';
import type {
  AsBuiltChangeDto,
  CancelInstallJobDto,
  ChecklistItemDto,
  ChecklistProgressDto,
  CompleteInstallJobDto,
  CreateAsBuiltChangeDto,
  CreateChecklistItemDto,
  CreateInstallJobDto,
  CreateInstallPhotoDto,
  CreateMaterialDto,
  CrewMemberDto,
  InstallJobDto,
  InstallJobPageDto,
  InstallJobQueryDto,
  InstallJobSummaryDto,
  InstallPhotoDto,
  InstallPhotoUploadDto,
  MaterialDto,
  ScheduleInstallDayDto,
  UpdateChecklistItemDto,
  UpdateInstallJobDto,
} from './installs.dto.js';

export type InstallJobRow = typeof installJobs.$inferSelect;
type ChecklistRow = typeof installChecklistItems.$inferSelect;
type PhotoRow = typeof installPhotos.$inferSelect;
type MaterialRow = typeof installMaterials.$inferSelect;
type AsBuiltRow = typeof asBuiltChanges.$inferSelect;

const AUDITED = ['title', 'status', 'notes', 'completionNotes', 'cancelReason'] as const;

/**
 * Install jobs: the crew, the install days (appointments of the project), the checklist ticked on
 * site, before and after photos, materials used and as-built changes, which are written into the
 * lighting plan as they are recorded. Built for phones on site: every create takes a client-made
 * id so a retry after a dropped signal changes nothing, and the first thing the crew records
 * starts the job.
 */
@Injectable()
export class InstallJobsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly context: RequestContext,
    private readonly events: DomainEventsService,
    private readonly projects: ProjectsService,
    private readonly companies: CompaniesService,
    private readonly appointments: AppointmentsService,
    private readonly templates: ChecklistTemplatesService,
    private readonly media: MediaService,
    private readonly planItems: PlanItemsService,
    private readonly catalog: CatalogService,
    private readonly accessories: AccessoriesService,
    private readonly orders: PurchaseOrdersService,
  ) {}

  // ---- Planning (office) ----

  /** Makes the project's install job with its crew and a copy of a checklist. */
  async create(projectId: string, input: CreateInstallJobDto): Promise<InstallJobDto> {
    const { companyId } = this.context.requireTenant();
    const actor = this.context.requireActor();
    const id = input.id ?? newId();

    return this.db.tenant(async (tx) => {
      const [replay] = await tx.select().from(installJobs).where(eq(installJobs.id, id));

      if (replay) {
        if (replay.projectId !== projectId) {
          throw AppError.conflict('id_conflict', 'This id is already used. Generate a new one.');
        }

        return this.toDtoInTx(tx, replay);
      }

      const project = await this.projects.requireInTx(tx, projectId, true);
      const [live] = await tx
        .select({ id: installJobs.id })
        .from(installJobs)
        .where(
          and(eq(installJobs.projectId, projectId), sql`${installJobs.status} <> 'cancelled'`),
        );

      if (live) {
        throw AppError.conflict(
          'install_job_exists',
          'This project already has an install job. Add days to it, or cancel it first.',
          { installJobId: live.id },
        );
      }

      const crew = crewOf(input.leadId ?? null, input.crewIds ?? []);

      await this.companies.requireActiveMembersInTx(
        tx,
        crew.map((member) => member.userId),
      );

      const template = await this.templates.resolveInTx(tx, input.checklistTemplateId);
      const [created] = await tx
        .insert(installJobs)
        .values({
          id,
          companyId,
          projectId,
          title: input.title ?? `Install: ${project.name}`,
          notes: input.notes ?? null,
          checklistTemplateId: template.id,
          createdBy: actor.userId,
          updatedBy: actor.userId,
        })
        .returning();

      await this.setCrew(tx, created!, crew);

      if (template.items.length > 0) {
        await tx.insert(installChecklistItems).values(
          template.items.map((item, position) => ({
            id: newId(),
            companyId,
            installJobId: id,
            position,
            section: item.section,
            title: item.title,
            required: item.required,
            createdBy: actor.userId,
            updatedBy: actor.userId,
          })),
        );
      }

      await this.audit.record(tx, {
        action: 'install_job.created',
        targetType: 'install_job',
        targetId: id,
        projectId,
        after: { ...audited(created!), crew, checklistItems: template.items.length },
      });

      return this.toDtoInTx(tx, created!);
    });
  }

  async update(id: string, input: UpdateInstallJobDto): Promise<InstallJobDto> {
    return this.db.tenant(async (tx) => {
      const before = await this.requireInTx(tx, id, true);

      await this.checkVersion(tx, before, input.version);
      this.requireOpen(before);

      const [after] = await tx
        .update(installJobs)
        .set({
          title: input.title ?? before.title,
          notes: input.notes === undefined ? before.notes : input.notes,
          ...this.touched(),
        })
        .where(eq(installJobs.id, id))
        .returning();
      let crew: Array<{ userId: string; role: CrewRole }> | undefined;

      if (input.leadId !== undefined || input.crewIds !== undefined) {
        const current = await this.crewOf(tx, id);
        const lead =
          input.leadId === undefined
            ? (current.find((member) => member.role === 'lead')?.userId ?? null)
            : input.leadId;
        const members =
          input.crewIds ??
          current.filter((member) => member.role === 'member').map((member) => member.userId);

        crew = crewOf(lead, members);
        await this.companies.requireActiveMembersInTx(
          tx,
          crew.map((member) => member.userId),
        );
        await this.setCrew(tx, after!, crew);
      }

      await this.audit.record(tx, {
        action: 'install_job.updated',
        targetType: 'install_job',
        targetId: id,
        projectId: before.projectId,
        before: audited(before),
        after: { ...audited(after!), ...(crew ? { crew } : {}) },
      });

      return this.toDtoInTx(tx, after!);
    });
  }

  /**
   * Books an install day on the team calendar for the crew (or the members given), with the
   * usual conflict check, and tells the client.
   */
  async scheduleDay(id: string, input: ScheduleInstallDayDto): Promise<InstallJobDto> {
    return this.db.tenant(async (tx) => {
      const job = await this.requireInTx(tx, id, true);

      this.requireOpen(job);

      const crew = (await this.crewOf(tx, id)).map((member) => member.userId);

      await this.appointments.createInTx(tx, {
        id: input.id,
        type: 'install',
        title: job.title,
        startsAt: input.startsAt,
        endsAt: input.endsAt,
        projectId: job.projectId,
        assigneeIds: input.assigneeIds ?? (crew.length > 0 ? crew : undefined),
        notes: input.notes,
        notifyClient: input.notifyClient,
        allowOverlap: input.allowOverlap,
      });

      return this.toDtoInTx(tx, job);
    });
  }

  async cancel(id: string, input: CancelInstallJobDto): Promise<InstallJobDto> {
    return this.db.tenant(async (tx) => {
      const before = await this.requireInTx(tx, id, true);

      await this.checkVersion(tx, before, input.version);

      if (before.status === 'cancelled') {
        return this.toDtoInTx(tx, before);
      }

      if (before.status === 'completed') {
        throw AppError.conflict('install_job_completed', 'A completed install cannot be cancelled');
      }

      const [after] = await tx
        .update(installJobs)
        .set({
          status: 'cancelled',
          cancelledAt: new Date(),
          cancelReason: input.reason ?? null,
          ...this.touched(),
        })
        .where(eq(installJobs.id, id))
        .returning();

      await this.record(tx, 'install_job.cancelled', before, after!);

      return this.toDtoInTx(tx, after!);
    });
  }

  // ---- On site (crew) ----

  async start(id: string): Promise<InstallJobDto> {
    return this.db.tenant(async (tx) => {
      const job = await this.requireWorkable(tx, id);

      return this.toDtoInTx(tx, await this.beginInTx(tx, job));
    });
  }

  async addChecklistItem(id: string, input: CreateChecklistItemDto): Promise<InstallJobDto> {
    return this.db.tenant(async (tx) => {
      const job = await this.requireWorkable(tx, id);
      const itemId = input.id ?? newId();

      if (!(await this.isReplay(tx, installChecklistItems, itemId, id))) {
        const [last] = await tx
          .select({ position: sql<number>`coalesce(max(${installChecklistItems.position}), -1)` })
          .from(installChecklistItems)
          .where(eq(installChecklistItems.installJobId, id));
        const userId = this.context.requireActor().userId;

        await tx.insert(installChecklistItems).values({
          id: itemId,
          companyId: job.companyId,
          installJobId: id,
          position: (last?.position ?? -1) + 1,
          section: input.section ?? null,
          title: input.title,
          required: input.required ?? false,
          createdBy: userId,
          updatedBy: userId,
        });
        await this.audit.record(tx, {
          action: 'install_job.checklist_item_added',
          targetType: 'install_job',
          targetId: id,
          projectId: job.projectId,
          after: { itemId, title: input.title, required: input.required ?? false },
        });
      }

      return this.toDtoInTx(tx, job);
    });
  }

  /** Ticks or unticks a step, or notes on it. Ticking is idempotent: done twice stays done once. */
  async updateChecklistItem(
    id: string,
    itemId: string,
    input: UpdateChecklistItemDto,
  ): Promise<InstallJobDto> {
    const actor = this.context.requireActor();

    return this.db.tenant(async (tx) => {
      let job = await this.requireWorkable(tx, id);
      const [before] = await tx
        .select()
        .from(installChecklistItems)
        .where(
          and(eq(installChecklistItems.id, itemId), eq(installChecklistItems.installJobId, id)),
        )
        .for('update');

      if (!before) {
        throw AppError.notFound('checklist_item');
      }

      const done = input.done ?? before.doneAt !== null;
      const changed = done !== (before.doneAt !== null);
      const [after] = await tx
        .update(installChecklistItems)
        .set({
          ...(changed
            ? { doneAt: done ? new Date() : null, doneBy: done ? actor.userId : null }
            : {}),
          note: input.note === undefined ? before.note : input.note,
          updatedAt: new Date(),
          updatedBy: actor.userId,
          version: sql`${installChecklistItems.version} + 1`,
        })
        .where(eq(installChecklistItems.id, itemId))
        .returning();

      if (changed || input.note !== undefined) {
        job = await this.beginInTx(tx, job);
        await this.audit.record(tx, {
          action: done ? 'install_job.checklist_item_done' : 'install_job.checklist_item_undone',
          targetType: 'install_job',
          targetId: id,
          projectId: job.projectId,
          before: { itemId, done: before.doneAt !== null, note: before.note },
          after: { itemId, done: after!.doneAt !== null, note: after!.note },
          metadata: { title: before.title },
        });
      }

      return this.toDtoInTx(tx, job);
    });
  }

  /**
   * Starts a photo upload (before, during, after, or at night with the lights on). PUT the bytes
   * to the URL, then call complete. Allowed after the job is completed too, for night photos at
   * the walkthrough.
   */
  async createPhoto(id: string, input: CreateInstallPhotoDto): Promise<InstallPhotoUploadDto> {
    const { photo, media } = await this.db.tenant(async (tx) => {
      const job = await this.requireWorkable(tx, id, true);
      const mediaId = input.id ?? newId();
      const [replay] = await tx.select().from(installPhotos).where(eq(installPhotos.id, mediaId));

      if (replay && replay.installJobId !== id) {
        throw AppError.conflict('id_conflict', 'This id is already used. Generate a new one.');
      }

      if (input.checklistItemId) {
        await this.requireChecklistItem(tx, id, input.checklistItemId);
      }

      const media = await this.media.createUploadInTx(
        tx,
        job.projectId,
        {
          id: mediaId,
          contentType: input.contentType,
          byteSize: input.byteSize,
          filename: input.filename,
          width: input.width,
          height: input.height,
        },
        'install_photo',
      );
      const userId = this.context.requireActor().userId;
      const [row] = replay
        ? [replay]
        : await tx
            .insert(installPhotos)
            .values({
              id: mediaId,
              companyId: job.companyId,
              installJobId: id,
              mediaId,
              phase: input.phase,
              caption: input.caption ?? null,
              checklistItemId: input.checklistItemId ?? null,
              createdBy: userId,
              updatedBy: userId,
            })
            .returning();

      if (job.status === 'planned') {
        await this.beginInTx(tx, job);
      }

      return { photo: row!, media };
    });
    const upload = await this.media.uploadOf(media);

    return { media: upload.media, upload: upload.upload, photo: toPhotoDto(photo, upload.media) };
  }

  /** Called after the PUT: checks the file arrived (see media) and returns the photo. */
  async completePhoto(id: string, photoId: string): Promise<InstallPhotoDto> {
    const { job, photo } = await this.db.tenant(async (tx) => {
      const workable = await this.requireWorkable(tx, id, true);
      const [row] = await tx
        .select()
        .from(installPhotos)
        .where(and(eq(installPhotos.id, photoId), eq(installPhotos.installJobId, id)));

      if (!row) {
        throw AppError.notFound('install_photo');
      }

      return { job: workable, photo: row };
    });
    const media = await this.media.complete(job.projectId, photo.mediaId);

    return toPhotoDto(photo, media);
  }

  async addMaterial(id: string, input: CreateMaterialDto): Promise<InstallJobDto> {
    return this.db.tenant(async (tx) => {
      let job = await this.requireWorkable(tx, id);
      const materialId = input.id ?? newId();

      if (await this.isReplay(tx, installMaterials, materialId, id)) {
        return this.toDtoInTx(tx, job);
      }

      if (input.fixtureId && input.accessoryId) {
        throw new AppError(
          HttpStatus.UNPROCESSABLE_ENTITY,
          'material_invalid',
          'A material is a fixture, an accessory, or neither (custom), not both',
        );
      }

      let description = input.description;
      let unit = 'each';

      if (input.fixtureId) {
        const fixture = (await this.catalog.findFixtures(tx, [input.fixtureId])).get(
          input.fixtureId,
        );

        if (!fixture) {
          throw AppError.notFound('fixture');
        }

        description ??= `${fixture.brandName} ${fixture.model} ${fixture.name}`;
      } else if (input.accessoryId) {
        const accessory = (await this.accessories.findInTx(tx, [input.accessoryId])).get(
          input.accessoryId,
        );

        if (!accessory) {
          throw AppError.notFound('accessory');
        }

        description ??= `${accessory.brandName} ${accessory.model} ${accessory.name}`;
        unit = accessory.unit;
      } else if (!description) {
        throw new AppError(
          HttpStatus.UNPROCESSABLE_ENTITY,
          'material_invalid',
          'Say what a custom material is (description)',
        );
      }

      const userId = this.context.requireActor().userId;
      const [created] = await tx
        .insert(installMaterials)
        .values({
          id: materialId,
          companyId: job.companyId,
          installJobId: id,
          itemType: input.fixtureId ? 'fixture' : input.accessoryId ? 'accessory' : 'custom',
          fixtureId: input.fixtureId ?? null,
          accessoryId: input.accessoryId ?? null,
          description: description!,
          quantity: input.quantity,
          unit: input.unit ?? unit,
          notes: input.notes ?? null,
          createdBy: userId,
          updatedBy: userId,
        })
        .returning();

      job = await this.beginInTx(tx, job);
      await this.audit.record(tx, {
        action: 'install_job.material_added',
        targetType: 'install_job',
        targetId: id,
        projectId: job.projectId,
        after: { materialId, description: created!.description, quantity: created!.quantity },
      });

      return this.toDtoInTx(tx, job);
    });
  }

  async removeMaterial(id: string, materialId: string): Promise<InstallJobDto> {
    return this.db.tenant(async (tx) => {
      const job = await this.requireWorkable(tx, id);
      const [removed] = await tx
        .delete(installMaterials)
        .where(and(eq(installMaterials.id, materialId), eq(installMaterials.installJobId, id)))
        .returning();

      if (!removed) {
        throw AppError.notFound('material');
      }

      await this.audit.record(tx, {
        action: 'install_job.material_removed',
        targetType: 'install_job',
        targetId: id,
        projectId: job.projectId,
        before: { materialId, description: removed.description, quantity: removed.quantity },
      });

      return this.toDtoInTx(tx, job);
    });
  }

  /**
   * Records a change from the plan and writes it into the lighting plan (when the project has
   * one), so the plan, and the handover pack, show what is really in the ground.
   */
  async recordAsBuilt(id: string, input: CreateAsBuiltChangeDto): Promise<InstallJobDto> {
    return this.db.tenant(async (tx) => {
      let job = await this.requireWorkable(tx, id);
      const changeId = input.id ?? newId();

      if (await this.isReplay(tx, asBuiltChanges, changeId, id)) {
        return this.toDtoInTx(tx, job);
      }

      requireAsBuiltFields(input);

      const result = await this.planItems.applyAsBuiltInTx(tx, job.projectId, {
        kind: input.kind,
        planFixtureId: input.planFixtureId ?? null,
        fixtureId: input.fixtureId ?? null,
        x: input.x ?? null,
        y: input.y ?? null,
        label: input.label ?? null,
        source: { installJobId: id, changeId },
      });
      const userId = this.context.requireActor().userId;

      await tx.insert(asBuiltChanges).values({
        id: changeId,
        companyId: job.companyId,
        installJobId: id,
        kind: input.kind,
        planFixtureId: result.planFixtureId,
        fixtureId: input.fixtureId ?? null,
        x: input.x ?? null,
        y: input.y ?? null,
        note: input.note ?? null,
        appliedAt: result.applied ? new Date() : null,
        createdBy: userId,
        updatedBy: userId,
      });
      job = await this.beginInTx(tx, job);
      await this.audit.record(tx, {
        action: 'install_job.as_built_recorded',
        targetType: 'install_job',
        targetId: id,
        projectId: job.projectId,
        after: {
          changeId,
          kind: input.kind,
          planFixtureId: result.planFixtureId,
          fixtureId: input.fixtureId ?? null,
          applied: result.applied,
        },
      });

      return this.toDtoInTx(tx, job);
    });
  }

  /**
   * The crew is done: every required checklist step must be ticked. Moves the project to
   * installed. The walkthrough and handover come next.
   */
  async complete(id: string, input: CompleteInstallJobDto): Promise<InstallJobDto> {
    const actor = this.context.requireActor();

    return this.db.tenant(async (tx) => {
      const before = await this.requireWorkable(tx, id);

      await this.checkVersion(tx, before, input.version);

      const left = await tx
        .select({ id: installChecklistItems.id, title: installChecklistItems.title })
        .from(installChecklistItems)
        .where(
          and(
            eq(installChecklistItems.installJobId, id),
            eq(installChecklistItems.required, true),
            sql`${installChecklistItems.doneAt} IS NULL`,
          ),
        )
        .orderBy(asc(installChecklistItems.position));

      if (left.length > 0) {
        throw AppError.conflict(
          'checklist_incomplete',
          `Tick the required steps first: ${left.map((item) => item.title).join('; ')}`,
          { itemIds: left.map((item) => item.id) },
        );
      }

      const now = new Date();
      const [after] = await tx
        .update(installJobs)
        .set({
          status: 'completed',
          startedAt: before.startedAt ?? now,
          completedAt: now,
          completedBy: actor.userId,
          completionNotes: input.notes ?? null,
          ...this.touched(),
        })
        .where(eq(installJobs.id, id))
        .returning();
      const changes = await tx
        .select({ id: asBuiltChanges.id })
        .from(asBuiltChanges)
        .where(eq(asBuiltChanges.installJobId, id));

      await this.record(tx, 'install_job.completed', before, after!);
      await this.events.publish(tx, {
        type: 'install.completed',
        projectId: after!.projectId,
        data: {
          installJobId: id,
          title: after!.title,
          asBuiltChanges: changes.length,
          completedBy: actor.userId,
        },
      });
      await this.projects.advanceStageInTx(tx, after!.projectId, 'installed');

      return this.toDtoInTx(tx, after!);
    });
  }

  // ---- Reading ----

  async get(id: string): Promise<InstallJobDto> {
    return this.db.tenant(async (tx) => {
      const job = await this.requireInTx(tx, id);

      return this.toDtoInTx(tx, job);
    });
  }

  async listForProject(projectId: string): Promise<InstallJobDto[]> {
    return this.db.tenant(async (tx) => {
      await this.projects.requireInTx(tx, projectId);

      const rows = await tx
        .select()
        .from(installJobs)
        .where(eq(installJobs.projectId, projectId))
        .orderBy(asc(installJobs.createdAt), asc(installJobs.id));
      const dtos: InstallJobDto[] = [];

      for (const row of rows) {
        dtos.push(await this.toDtoInTx(tx, row));
      }

      return dtos;
    });
  }

  /** The company's install jobs, newest first; `mine` for a crew member's own list. */
  async list(query: InstallJobQueryDto): Promise<InstallJobPageDto> {
    const { companyId } = this.context.requireTenant();
    const actor = this.context.requireActor();
    const filters: SQL[] = [eq(installJobs.companyId, companyId)];

    if (query.status) {
      filters.push(eq(installJobs.status, query.status));
    }

    if (query.mine) {
      filters.push(
        sql`EXISTS (SELECT 1 FROM ${installCrew} WHERE ${installCrew.installJobId} = ${installJobs.id} AND ${installCrew.userId} = ${actor.userId})`,
      );
    }

    if (query.cursor) {
      const { at, id } = decodeCursor(query.cursor);

      filters.push(
        or(
          lt(installJobs.createdAt, at),
          and(eq(installJobs.createdAt, at), lt(installJobs.id, id)),
        )!,
      );
    }

    return this.db.tenant(async (tx) => {
      const rows = await tx
        .select()
        .from(installJobs)
        .where(and(...filters))
        .orderBy(desc(installJobs.createdAt), desc(installJobs.id))
        .limit(query.limit + 1);
      const page = toPage(rows, query.limit, (row) => ({ at: row.createdAt, id: row.id }));
      const items: InstallJobSummaryDto[] = [];

      for (const row of page.items) {
        const checklist = await this.checklistOf(tx, row.id);
        const days = await this.appointments.forProjectInTx(tx, row.projectId, 'install');
        const next = days.find(
          (day) => day.status === 'scheduled' && day.endsAt.getTime() > Date.now(),
        );

        items.push({
          id: row.id,
          projectId: row.projectId,
          title: row.title,
          status: row.status,
          crew: await this.crewOf(tx, row.id),
          progress: progressOf(checklist),
          nextDayStartsAt: next?.startsAt ?? null,
          createdAt: row.createdAt,
          version: row.version,
        });
      }

      return { items, nextCursor: page.nextCursor };
    });
  }

  // ---- For handovers ----

  async requireInTx(tx: Tx, id: string, forUpdate = false): Promise<InstallJobRow> {
    const query = tx.select().from(installJobs).where(eq(installJobs.id, id));
    const [row] = forUpdate ? await query.for('update') : await query;

    if (!row) {
      throw AppError.notFound('install_job');
    }

    return row;
  }

  /** The project's live (not cancelled) install job, if any. */
  async liveForProjectInTx(tx: Tx, projectId: string): Promise<InstallJobRow | null> {
    const [row] = await tx
      .select()
      .from(installJobs)
      .where(and(eq(installJobs.projectId, projectId), sql`${installJobs.status} <> 'cancelled'`));

    return row ?? null;
  }

  /** Uploaded photos of a job, oldest first, for the handover pack. */
  async readyPhotosInTx(
    tx: Tx,
    installJobId: string,
  ): Promise<Array<{ photo: PhotoRow; media: typeof mediaAssets.$inferSelect }>> {
    const rows = await tx
      .select({ photo: installPhotos, media: mediaAssets })
      .from(installPhotos)
      .innerJoin(mediaAssets, eq(mediaAssets.id, installPhotos.mediaId))
      .where(
        and(
          eq(installPhotos.installJobId, installJobId),
          eq(mediaAssets.status, 'ready'),
          sql`${mediaAssets.deletedAt} IS NULL`,
        ),
      )
      .orderBy(asc(installPhotos.createdAt), asc(installPhotos.id));

    return rows;
  }

  /** For handovers: who was on the crew, lead first. */
  async crewIdsInTx(tx: Tx, installJobId: string): Promise<string[]> {
    return (await this.crewOf(tx, installJobId)).map((member) => member.userId);
  }

  /** Whether the current user may work this job: installers only on jobs they are crew on. */
  async requireCrewInTx(tx: Tx, job: InstallJobRow): Promise<void> {
    const { role } = this.context.requireTenant();

    if (role !== 'installer') {
      return;
    }

    const userId = this.context.requireActor().userId;
    const crew = await this.crewOf(tx, job.id);

    if (!crew.some((member) => member.userId === userId)) {
      throw AppError.forbidden('not_on_crew', "You are not on this job's crew");
    }
  }

  // ---- Internals ----

  /** A job the crew can record on: not cancelled; completed only when `allowCompleted`. */
  private async requireWorkable(
    tx: Tx,
    id: string,
    allowCompleted = false,
  ): Promise<InstallJobRow> {
    const job = await this.requireInTx(tx, id, true);

    await this.requireCrewInTx(tx, job);

    if (job.status === 'cancelled') {
      throw AppError.conflict('install_job_cancelled', 'This install job was cancelled');
    }

    if (job.status === 'completed' && !allowCompleted) {
      throw AppError.conflict('install_job_completed', 'This install job is already completed');
    }

    return job;
  }

  private requireOpen(job: InstallJobRow): void {
    if (job.status === 'cancelled' || job.status === 'completed') {
      throw AppError.conflict(
        `install_job_${job.status}`,
        job.status === 'cancelled'
          ? 'This install job was cancelled'
          : 'This install job is already completed',
      );
    }
  }

  /** The first thing the crew records starts the job. */
  private async beginInTx(tx: Tx, job: InstallJobRow): Promise<InstallJobRow> {
    if (job.status !== 'planned') {
      return job;
    }

    const [after] = await tx
      .update(installJobs)
      .set({ status: 'in_progress', startedAt: new Date(), ...this.touched() })
      .where(eq(installJobs.id, job.id))
      .returning();

    await this.record(tx, 'install_job.started', job, after!);

    return after!;
  }

  private async isReplay(
    tx: Tx,
    table: typeof installChecklistItems | typeof installMaterials | typeof asBuiltChanges,
    id: string,
    installJobId: string,
  ): Promise<boolean> {
    const [row] = await tx
      .select({ installJobId: table.installJobId })
      .from(table)
      .where(eq(table.id, id));

    if (row && row.installJobId !== installJobId) {
      throw AppError.conflict('id_conflict', 'This id is already used. Generate a new one.');
    }

    return row !== undefined;
  }

  private async requireChecklistItem(tx: Tx, jobId: string, itemId: string): Promise<void> {
    const [row] = await tx
      .select({ id: installChecklistItems.id })
      .from(installChecklistItems)
      .where(
        and(eq(installChecklistItems.id, itemId), eq(installChecklistItems.installJobId, jobId)),
      );

    if (!row) {
      throw AppError.notFound('checklist_item');
    }
  }

  private async setCrew(
    tx: Tx,
    job: InstallJobRow,
    crew: Array<{ userId: string; role: CrewRole }>,
  ): Promise<void> {
    await tx.delete(installCrew).where(eq(installCrew.installJobId, job.id));

    if (crew.length > 0) {
      await tx.insert(installCrew).values(
        crew.map((member) => ({
          companyId: job.companyId,
          installJobId: job.id,
          userId: member.userId,
          role: member.role,
        })),
      );
    }
  }

  private async crewOf(tx: Tx, jobId: string): Promise<CrewMemberDto[]> {
    const rows = await tx
      .select({ userId: installCrew.userId, role: installCrew.role })
      .from(installCrew)
      .where(eq(installCrew.installJobId, jobId))
      .orderBy(sql`${installCrew.role} = 'lead' DESC`, asc(installCrew.userId));

    return rows;
  }

  private async checklistOf(tx: Tx, jobId: string): Promise<ChecklistRow[]> {
    return tx
      .select()
      .from(installChecklistItems)
      .where(eq(installChecklistItems.installJobId, jobId))
      .orderBy(asc(installChecklistItems.position), asc(installChecklistItems.createdAt));
  }

  private async checkVersion(tx: Tx, job: InstallJobRow, version: number): Promise<void> {
    if (job.version !== version) {
      throw AppError.versionConflict('install job', await this.toDtoInTx(tx, job));
    }
  }

  private touched() {
    return {
      updatedAt: new Date(),
      updatedBy: this.context.requireActor().userId,
      version: sql`${installJobs.version} + 1`,
    };
  }

  private async record(
    tx: Tx,
    action: string,
    before: InstallJobRow,
    after: InstallJobRow,
  ): Promise<void> {
    await this.audit.record(tx, {
      action,
      targetType: 'install_job',
      targetId: after.id,
      projectId: after.projectId,
      before: audited(before),
      after: audited(after),
    });
  }

  async toDtoInTx(tx: Tx, row: InstallJobRow): Promise<InstallJobDto> {
    const checklist = await this.checklistOf(tx, row.id);
    const photos = await this.readyPhotosInTx(tx, row.id);
    const materials = await tx
      .select()
      .from(installMaterials)
      .where(eq(installMaterials.installJobId, row.id))
      .orderBy(asc(installMaterials.createdAt), asc(installMaterials.id));
    const changes = await tx
      .select()
      .from(asBuiltChanges)
      .where(eq(asBuiltChanges.installJobId, row.id))
      .orderBy(asc(asBuiltChanges.createdAt), asc(asBuiltChanges.id));
    const days: AppointmentDto[] = (
      await this.appointments.forProjectInTx(tx, row.projectId, 'install')
    ).filter((day) => day.status !== 'cancelled');

    return {
      id: row.id,
      projectId: row.projectId,
      title: row.title,
      status: row.status,
      notes: row.notes,
      crew: await this.crewOf(tx, row.id),
      days,
      progress: progressOf(checklist),
      checklist: checklist.map(toChecklistDto),
      photos: await Promise.all(
        photos.map(async ({ photo, media }) => toPhotoDto(photo, await this.media.toDto(media))),
      ),
      materials: materials.map(toMaterialDto),
      asBuilt: changes.map(toAsBuiltDto),
      orders: await this.orders.summaryForProjectInTx(tx, row.projectId),
      startedAt: row.startedAt,
      completedAt: row.completedAt,
      completionNotes: row.completionNotes,
      cancelledAt: row.cancelledAt,
      cancelReason: row.cancelReason,
      createdAt: row.createdAt,
      version: row.version,
    };
  }
}

/** The lead first, then the rest; the lead is not listed twice. */
function crewOf(
  leadId: string | null,
  memberIds: string[],
): Array<{ userId: string; role: CrewRole }> {
  const members = [...new Set(memberIds)].filter((id) => id !== leadId);

  return [
    ...(leadId ? [{ userId: leadId, role: 'lead' as const }] : []),
    ...members.map((userId) => ({ userId, role: 'member' as const })),
  ];
}

function requireAsBuiltFields(input: CreateAsBuiltChangeDto): void {
  const problem =
    (input.kind === 'added' || input.kind === 'replaced') && !input.fixtureId
      ? 'Say which catalog fixture went in (fixtureId)'
      : input.kind !== 'added' && !input.planFixtureId
        ? 'Say which plan fixture changed (planFixtureId)'
        : input.kind === 'moved' && (input.x === undefined || input.y === undefined)
          ? 'Say where it was moved to (x, y)'
          : (input.x === undefined) !== (input.y === undefined)
            ? 'Give both x and y'
            : null;

  if (problem) {
    throw new AppError(HttpStatus.UNPROCESSABLE_ENTITY, 'as_built_invalid', problem);
  }
}

export function progressOf(items: ChecklistRow[]): ChecklistProgressDto {
  return {
    done: items.filter((item) => item.doneAt !== null).length,
    total: items.length,
    requiredLeft: items.filter((item) => item.required && item.doneAt === null).length,
  };
}

function toChecklistDto(row: ChecklistRow): ChecklistItemDto {
  return {
    id: row.id,
    section: row.section,
    title: row.title,
    required: row.required,
    done: row.doneAt !== null,
    doneAt: row.doneAt,
    doneBy: row.doneBy,
    note: row.note,
  };
}

function toPhotoDto(row: PhotoRow, media: InstallPhotoDto['media']): InstallPhotoDto {
  return {
    id: row.id,
    phase: row.phase,
    caption: row.caption,
    checklistItemId: row.checklistItemId,
    media,
  };
}

function toMaterialDto(row: MaterialRow): MaterialDto {
  return {
    id: row.id,
    itemType: row.itemType,
    fixtureId: row.fixtureId,
    accessoryId: row.accessoryId,
    description: row.description,
    quantity: row.quantity,
    unit: row.unit,
    notes: row.notes,
  };
}

function toAsBuiltDto(row: AsBuiltRow): AsBuiltChangeDto {
  return {
    id: row.id,
    kind: row.kind,
    planFixtureId: row.planFixtureId,
    fixtureId: row.fixtureId,
    x: row.x,
    y: row.y,
    note: row.note,
    applied: row.appliedAt !== null,
    createdAt: row.createdAt,
  };
}

function audited(row: InstallJobRow): Record<string, unknown> {
  return Object.fromEntries(AUDITED.map((key) => [key, row[key]]));
}
