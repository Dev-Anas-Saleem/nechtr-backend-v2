import { HttpStatus, Injectable } from '@nestjs/common';
import { and, asc, eq, sql } from 'drizzle-orm';

import { AppError } from '../../common/errors/app-error.js';
import { newId } from '../../common/ids.js';
import { RequestContext } from '../../common/request-context.js';
import { DatabaseService, type Tx } from '../../database/database.service.js';
import {
  fixtureAiming,
  handovers,
  handoverSignoffs,
  punchItems,
  type HandoverControl,
} from '../../database/schema/index.js';
import { AuditService } from '../audit/audit.service.js';
import { CatalogService } from '../catalog/catalog.service.js';
import { CompaniesService } from '../companies/companies.service.js';
import { DocumentsService } from '../documents/documents.service.js';
import { InstallJobsService, type InstallJobRow } from '../installs/install-jobs.service.js';
import { DomainEventsService } from '../jobs/events/domain-events.service.js';
import { PlanItemsService } from '../plan/plan-items.service.js';
import { ProjectsService } from '../projects/projects.service.js';
import {
  parseSignature,
  sha256Hex,
  type SigningContext,
} from '../proposals/proposal-signing.service.js';
import { AppointmentsService } from '../scheduling/appointments.service.js';
import type {
  AimingDto,
  CreateHandoverDto,
  CreatePunchItemDto,
  HandoverDto,
  HandoverFixtureDto,
  HandoverSignoffDto,
  PunchItemDto,
  ScheduleWalkthroughDto,
  SetAimingDto,
  SignHandoverDto,
  UpdateHandoverDto,
  UpdatePunchItemDto,
} from './handovers.dto.js';

export type HandoverRow = typeof handovers.$inferSelect;
export type AimingRow = typeof fixtureAiming.$inferSelect;
export type PunchItemRow = typeof punchItems.$inferSelect;
export type SignoffRow = typeof handoverSignoffs.$inferSelect;

/**
 * What the client agrees to by signing off, in plain words, stored word for word with the
 * sign-off (the same approach as signing a proposal).
 */
export function handoverConsentText(companyName: string): string {
  return (
    `I walked through my new lighting with ${companyName} and accept the work as installed, ` +
    `with the settings and any open punch items listed. I agree to sign electronically: my typed ` +
    `name, and my drawn signature if I add one, mean the same as signing on paper.`
  );
}

/**
 * The night walkthrough and handover: the walkthrough appointment, the aiming log per fixture
 * (written back to the lighting plan), the punch list, the client's sign-off on the crew's
 * device, and the handover pack PDF made when they sign. Signing off moves the project to
 * handed_over and publishes handover.completed (which drafts the final invoice).
 */
@Injectable()
export class HandoversService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly context: RequestContext,
    private readonly events: DomainEventsService,
    private readonly projects: ProjectsService,
    private readonly companies: CompaniesService,
    private readonly installs: InstallJobsService,
    private readonly appointments: AppointmentsService,
    private readonly planItems: PlanItemsService,
    private readonly catalog: CatalogService,
    private readonly documents: DocumentsService,
  ) {}

  /** Starts the handover of a project that has an install job. */
  async create(projectId: string, input: CreateHandoverDto): Promise<HandoverDto> {
    const { companyId } = this.context.requireTenant();
    const userId = this.context.requireActor().userId;
    const id = input.id ?? newId();

    return this.db.tenant(async (tx) => {
      const [replay] = await tx.select().from(handovers).where(eq(handovers.id, id));

      if (replay) {
        if (replay.projectId !== projectId) {
          throw AppError.conflict('id_conflict', 'This id is already used. Generate a new one.');
        }

        return this.toDtoInTx(tx, replay);
      }

      await this.projects.requireInTx(tx, projectId, true);

      const [existing] = await tx
        .select({ id: handovers.id })
        .from(handovers)
        .where(eq(handovers.projectId, projectId));

      if (existing) {
        throw AppError.conflict('handover_exists', 'This project already has a handover', {
          handoverId: existing.id,
        });
      }

      const job = await this.installs.liveForProjectInTx(tx, projectId);

      if (!job) {
        throw AppError.conflict(
          'install_job_required',
          'Make the install job first: the handover follows the install',
        );
      }

      const [created] = await tx
        .insert(handovers)
        .values({
          id,
          companyId,
          projectId,
          installJobId: job.id,
          controls: input.controls ?? [],
          notes: input.notes ?? null,
          createdBy: userId,
          updatedBy: userId,
        })
        .returning();

      await this.audit.record(tx, {
        action: 'handover.created',
        targetType: 'handover',
        targetId: id,
        projectId,
        after: { installJobId: job.id, controls: created!.controls, notes: created!.notes },
      });

      return this.toDtoInTx(tx, created!);
    });
  }

  async update(id: string, input: UpdateHandoverDto): Promise<HandoverDto> {
    return this.db.tenant(async (tx) => {
      const { handover: before } = await this.requireOpen(tx, id);

      if (before.version !== input.version) {
        throw AppError.versionConflict('handover', await this.toDtoInTx(tx, before));
      }

      const [after] = await tx
        .update(handovers)
        .set({
          ...(input.controls !== undefined ? { controls: input.controls } : {}),
          ...(input.notes !== undefined ? { notes: input.notes } : {}),
          ...this.touched(),
        })
        .where(eq(handovers.id, id))
        .returning();

      await this.audit.record(tx, {
        action: 'handover.updated',
        targetType: 'handover',
        targetId: id,
        projectId: before.projectId,
        before: { controls: before.controls, notes: before.notes },
        after: { controls: after!.controls, notes: after!.notes },
      });

      return this.toDtoInTx(tx, after!);
    });
  }

  /** Books the night walkthrough with the client: by default the install crew goes. */
  async scheduleWalkthrough(id: string, input: ScheduleWalkthroughDto): Promise<HandoverDto> {
    return this.db.tenant(async (tx) => {
      const { handover } = await this.requireOpen(tx, id);
      const project = await this.projects.requireInTx(tx, handover.projectId);
      const crew = await this.installs.crewIdsInTx(tx, handover.installJobId);

      await this.appointments.createInTx(tx, {
        id: input.id,
        type: 'walkthrough',
        title: `Night walkthrough: ${project.name}`,
        startsAt: input.startsAt,
        endsAt: input.endsAt,
        projectId: handover.projectId,
        assigneeIds: input.assigneeIds ?? (crew.length > 0 ? crew : undefined),
        notes: input.notes,
        notifyClient: input.notifyClient,
        allowOverlap: input.allowOverlap,
      });

      return this.toDtoInTx(tx, handover);
    });
  }

  /**
   * Logs how a plan fixture was set at the walkthrough. Fields left out keep their value; the
   * direction is also written to the lighting plan, so the as-built plan shows it.
   */
  async setAiming(id: string, planFixtureId: string, input: SetAimingDto): Promise<HandoverDto> {
    return this.db.tenant(async (tx) => {
      const { handover } = await this.requireOpen(tx, id);
      const planFixture = (
        await this.planItems.fixturesOfProjectInTx(tx, handover.projectId)
      )?.find((fixture) => fixture.id === planFixtureId);

      if (!planFixture) {
        throw AppError.notFound('plan_fixture');
      }

      const userId = this.context.requireActor().userId;
      const values = {
        ...(input.aimDeg !== undefined ? { aimDeg: input.aimDeg } : {}),
        ...(input.beamDeg !== undefined ? { beamDeg: input.beamDeg } : {}),
        ...(input.brightnessPct !== undefined ? { brightnessPct: input.brightnessPct } : {}),
        ...(input.lamp !== undefined ? { lamp: input.lamp } : {}),
        ...(input.colorTempK !== undefined ? { colorTempK: input.colorTempK } : {}),
        ...(input.notes !== undefined ? { notes: input.notes } : {}),
      };
      const [row] = await tx
        .insert(fixtureAiming)
        .values({
          id: newId(),
          companyId: handover.companyId,
          handoverId: id,
          planFixtureId,
          fixtureId: planFixture.fixtureId,
          label: planFixture.label,
          ...values,
          createdBy: userId,
          updatedBy: userId,
        })
        .onConflictDoUpdate({
          target: [fixtureAiming.handoverId, fixtureAiming.planFixtureId],
          set: {
            ...values,
            fixtureId: planFixture.fixtureId,
            label: planFixture.label,
            updatedAt: new Date(),
            updatedBy: userId,
            version: sql`${fixtureAiming.version} + 1`,
          },
        })
        .returning();

      if (input.aimDeg !== undefined) {
        await this.planItems.applyAsBuiltInTx(tx, handover.projectId, {
          kind: 'aimed',
          planFixtureId,
          fixtureId: null,
          x: null,
          y: null,
          aimDeg: input.aimDeg,
          source: { handoverId: id, changeId: row!.id },
        });
      }

      await this.audit.record(tx, {
        action: 'handover.fixture_aimed',
        targetType: 'handover',
        targetId: id,
        projectId: handover.projectId,
        after: { planFixtureId, ...values },
      });

      return this.toDtoInTx(tx, await this.touch(tx, handover));
    });
  }

  async addPunchItem(id: string, input: CreatePunchItemDto): Promise<HandoverDto> {
    return this.db.tenant(async (tx) => {
      const { handover } = await this.requireOpen(tx, id);
      const itemId = input.id ?? newId();
      const [replay] = await tx.select().from(punchItems).where(eq(punchItems.id, itemId));

      if (replay) {
        if (replay.handoverId !== id) {
          throw AppError.conflict('id_conflict', 'This id is already used. Generate a new one.');
        }

        return this.toDtoInTx(tx, handover);
      }

      const userId = this.context.requireActor().userId;

      await tx.insert(punchItems).values({
        id: itemId,
        companyId: handover.companyId,
        handoverId: id,
        title: input.title,
        notes: input.notes ?? null,
        createdBy: userId,
        updatedBy: userId,
      });
      await this.audit.record(tx, {
        action: 'handover.punch_item_added',
        targetType: 'handover',
        targetId: id,
        projectId: handover.projectId,
        after: { itemId, title: input.title },
      });

      return this.toDtoInTx(tx, await this.touch(tx, handover));
    });
  }

  /**
   * Ticks a punch item done (or opens it again). Allowed after sign-off too: items the client
   * accepted as follow-ups get fixed on a later visit.
   */
  async updatePunchItem(
    id: string,
    itemId: string,
    input: UpdatePunchItemDto,
  ): Promise<HandoverDto> {
    return this.db.tenant(async (tx) => {
      const handover = await this.requireInTx(tx, id, true);

      await this.requireCrew(tx, handover);

      const [before] = await tx
        .select()
        .from(punchItems)
        .where(and(eq(punchItems.id, itemId), eq(punchItems.handoverId, id)));

      if (!before) {
        throw AppError.notFound('punch_item');
      }

      const userId = this.context.requireActor().userId;
      const done =
        input.done === undefined
          ? {}
          : input.done
            ? before.status === 'done'
              ? {}
              : { status: 'done' as const, doneAt: new Date(), doneBy: userId }
            : { status: 'open' as const, doneAt: null, doneBy: null };
      const [after] = await tx
        .update(punchItems)
        .set({
          ...done,
          ...(input.title !== undefined ? { title: input.title } : {}),
          ...(input.notes !== undefined ? { notes: input.notes } : {}),
          updatedAt: new Date(),
          updatedBy: userId,
          version: sql`${punchItems.version} + 1`,
        })
        .where(eq(punchItems.id, itemId))
        .returning();

      await this.audit.record(tx, {
        action: 'handover.punch_item_updated',
        targetType: 'handover',
        targetId: id,
        projectId: handover.projectId,
        before: { itemId, title: before.title, status: before.status, notes: before.notes },
        after: { itemId, title: after!.title, status: after!.status, notes: after!.notes },
      });

      return this.toDtoInTx(tx, await this.touch(tx, handover));
    });
  }

  /**
   * The client signs off on the crew's device at the end of the walkthrough. The install must be
   * completed, and punch items closed unless the client accepts them as follow-ups. Records the
   * evidence, starts the handover pack PDF, moves the project to handed_over and publishes
   * handover.completed.
   */
  async sign(id: string, input: SignHandoverDto, from: SigningContext): Promise<HandoverDto> {
    const actor = this.context.requireActor();

    if (!input.agree) {
      throw new AppError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'consent_required',
        'The client must agree to the sign-off wording',
      );
    }

    const signaturePng = input.signatureImage ? parseSignature(input.signatureImage) : null;
    const company = await this.companies.getCurrent();

    return this.db.tenant(async (tx) => {
      const { handover, job } = await this.requireOpen(tx, id);

      if (job.status !== 'completed') {
        throw AppError.conflict(
          'install_not_completed',
          'Complete the install job before the client signs off',
          { installJobId: job.id },
        );
      }

      const open = (await this.punchItemsOf(tx, id)).filter((item) => item.status === 'open');

      if (open.length > 0 && !input.acceptOpenItems) {
        throw AppError.conflict(
          'punch_items_open',
          `Fix the open punch items first, or sign off with them as follow-ups: ${open
            .map((item) => item.title)
            .join('; ')}`,
          { itemIds: open.map((item) => item.id) },
        );
      }

      const project = await this.projects.requireInTx(tx, handover.projectId, true);
      const summary = await this.summaryInTx(tx, handover);
      const summarySha256 = sha256Hex(Buffer.from(JSON.stringify(summary)));
      const now = new Date();
      const [signoff] = await tx
        .insert(handoverSignoffs)
        .values({
          id: newId(),
          companyId: handover.companyId,
          handoverId: id,
          signerName: input.signerName.trim(),
          signerEmail: input.signerEmail ?? null,
          method: signaturePng ? 'drawn' : 'typed',
          signaturePng: signaturePng?.toString('base64') ?? null,
          consentText: handoverConsentText(company.name),
          summarySha256,
          openPunchItems: open.length,
          signedBy: actor.userId,
          ipAddress: from.ipAddress,
          userAgent: from.userAgent?.slice(0, 500) ?? null,
          signedAt: now,
        })
        .returning();
      const { document } = await this.documents.createInTx(tx, {
        projectId: handover.projectId,
        customerId: null,
        kind: 'handover_pack',
        title: `Handover pack: ${project.name}`,
      });
      const [after] = await tx
        .update(handovers)
        .set({
          status: 'completed',
          completedAt: now,
          completedBy: actor.userId,
          documentId: document.id,
          sendPack: input.sendPack ?? true,
          ...this.touched(),
        })
        .where(eq(handovers.id, id))
        .returning();

      await this.audit.record(tx, {
        action: 'handover.signed',
        targetType: 'handover',
        targetId: id,
        projectId: handover.projectId,
        metadata: {
          signoffId: signoff!.id,
          signerName: signoff!.signerName,
          method: signoff!.method,
          openPunchItems: open.length,
          summarySha256,
          documentId: document.id,
          ipAddress: from.ipAddress,
        },
      });
      await this.events.publish(tx, {
        type: 'handover.completed',
        projectId: handover.projectId,
        data: {
          handoverId: id,
          installJobId: job.id,
          signerName: signoff!.signerName,
          openPunchItems: open.length,
          documentId: document.id,
          completedBy: actor.userId,
        },
      });
      await this.projects.advanceStageInTx(tx, handover.projectId, 'handed_over');

      return this.toDtoInTx(tx, after!);
    });
  }

  // ---- Reading ----

  async get(id: string): Promise<HandoverDto> {
    return this.db.tenant(async (tx) => {
      const handover = await this.requireInTx(tx, id);

      await this.requireCrew(tx, handover);

      return this.toDtoInTx(tx, handover);
    });
  }

  async getForProject(projectId: string): Promise<HandoverDto> {
    return this.db.tenant(async (tx) => {
      const [handover] = await tx
        .select()
        .from(handovers)
        .where(eq(handovers.projectId, projectId));

      if (!handover) {
        throw AppError.notFound('handover');
      }

      await this.requireCrew(tx, handover);

      return this.toDtoInTx(tx, handover);
    });
  }

  /** For the asset register: the project's handover, if it has one. */
  async findForProjectInTx(tx: Tx, projectId: string): Promise<HandoverRow | null> {
    const [row] = await tx.select().from(handovers).where(eq(handovers.projectId, projectId));

    return row ?? null;
  }

  async requireInTx(tx: Tx, id: string, forUpdate = false): Promise<HandoverRow> {
    const query = tx.select().from(handovers).where(eq(handovers.id, id));
    const [row] = forUpdate ? await query.for('update') : await query;

    if (!row) {
      throw AppError.notFound('handover');
    }

    return row;
  }

  async aimingOf(tx: Tx, id: string): Promise<AimingRow[]> {
    return tx.select().from(fixtureAiming).where(eq(fixtureAiming.handoverId, id));
  }

  async punchItemsOf(tx: Tx, id: string): Promise<PunchItemRow[]> {
    return tx
      .select()
      .from(punchItems)
      .where(eq(punchItems.handoverId, id))
      .orderBy(asc(punchItems.createdAt), asc(punchItems.id));
  }

  async signoffOf(tx: Tx, id: string): Promise<SignoffRow | null> {
    const [row] = await tx
      .select()
      .from(handoverSignoffs)
      .where(eq(handoverSignoffs.handoverId, id));

    return row ?? null;
  }

  /** Every fixture on the plan with its catalog name and how it was aimed, in plan order. */
  async fixturesInTx(tx: Tx, handover: HandoverRow): Promise<HandoverFixtureDto[]> {
    const onPlan = (await this.planItems.fixturesOfProjectInTx(tx, handover.projectId)) ?? [];
    const aiming = new Map(
      (await this.aimingOf(tx, handover.id)).map((row) => [row.planFixtureId, row]),
    );
    const catalog = await this.catalog.findFixtures(
      tx,
      onPlan.map((fixture) => fixture.fixtureId),
    );

    return onPlan.map((fixture) => {
      const aimed = aiming.get(fixture.id);
      const item = catalog.get(fixture.fixtureId);

      return {
        planFixtureId: fixture.id,
        fixtureId: fixture.fixtureId,
        fixtureName: item ? `${item.brandName} ${item.name}` : 'Fixture',
        label: fixture.label,
        aiming: aimed ? toAimingDto(aimed) : null,
      };
    });
  }

  async toDtoInTx(tx: Tx, row: HandoverRow): Promise<HandoverDto> {
    const company = await this.companies.getCurrent();
    const signoff = await this.signoffOf(tx, row.id);

    return {
      id: row.id,
      projectId: row.projectId,
      installJobId: row.installJobId,
      status: row.status,
      controls: row.controls,
      notes: row.notes,
      walkthroughs: await this.appointments.forProjectInTx(tx, row.projectId, 'walkthrough'),
      fixtures: await this.fixturesInTx(tx, row),
      punchItems: (await this.punchItemsOf(tx, row.id)).map(toPunchItemDto),
      consentText: signoff?.consentText ?? handoverConsentText(company.name),
      signoff: signoff ? toSignoffDto(signoff) : null,
      documentId: row.documentId,
      sendPack: row.sendPack,
      packSentAt: row.packSentAt,
      completedAt: row.completedAt,
      createdAt: row.createdAt,
      version: row.version,
    };
  }

  // ---- Internals ----

  /** What the client signs off, hashed into the sign-off: settings, fixtures, punch list. */
  private async summaryInTx(
    tx: Tx,
    handover: HandoverRow,
  ): Promise<{
    controls: HandoverControl[];
    fixtures: Array<
      Omit<HandoverFixtureDto, 'aiming'> & { aiming: Omit<AimingDto, 'updatedAt'> | null }
    >;
    punchItems: Array<{ title: string; status: string }>;
  }> {
    return {
      controls: handover.controls,
      fixtures: (await this.fixturesInTx(tx, handover)).map((fixture) => ({
        planFixtureId: fixture.planFixtureId,
        fixtureId: fixture.fixtureId,
        fixtureName: fixture.fixtureName,
        label: fixture.label,
        aiming: fixture.aiming
          ? {
              planFixtureId: fixture.aiming.planFixtureId,
              fixtureId: fixture.aiming.fixtureId,
              label: fixture.aiming.label,
              aimDeg: fixture.aiming.aimDeg,
              beamDeg: fixture.aiming.beamDeg,
              brightnessPct: fixture.aiming.brightnessPct,
              lamp: fixture.aiming.lamp,
              colorTempK: fixture.aiming.colorTempK,
              notes: fixture.aiming.notes,
            }
          : null,
      })),
      punchItems: (await this.punchItemsOf(tx, handover.id)).map((item) => ({
        title: item.title,
        status: item.status,
      })),
    };
  }

  /** A handover still being walked through, locked, with its install job; crew only. */
  private async requireOpen(
    tx: Tx,
    id: string,
  ): Promise<{ handover: HandoverRow; job: InstallJobRow }> {
    const handover = await this.requireInTx(tx, id, true);
    const job = await this.requireCrew(tx, handover);

    if (handover.status === 'completed') {
      throw AppError.conflict('handover_completed', 'The client already signed off this handover');
    }

    return { handover, job };
  }

  /** Installers only see and work handovers of jobs they crewed. */
  private async requireCrew(tx: Tx, handover: HandoverRow): Promise<InstallJobRow> {
    const job = await this.installs.requireInTx(tx, handover.installJobId);

    await this.installs.requireCrewInTx(tx, job);

    return job;
  }

  private async touch(tx: Tx, handover: HandoverRow): Promise<HandoverRow> {
    const [row] = await tx
      .update(handovers)
      .set(this.touched())
      .where(eq(handovers.id, handover.id))
      .returning();

    return row!;
  }

  private touched() {
    return {
      updatedAt: new Date(),
      updatedBy: this.context.requireActor().userId,
      version: sql`${handovers.version} + 1`,
    };
  }
}

function toAimingDto(row: AimingRow): AimingDto {
  return {
    planFixtureId: row.planFixtureId,
    fixtureId: row.fixtureId,
    label: row.label,
    aimDeg: row.aimDeg,
    beamDeg: row.beamDeg,
    brightnessPct: row.brightnessPct,
    lamp: row.lamp,
    colorTempK: row.colorTempK,
    notes: row.notes,
    updatedAt: row.updatedAt,
  };
}

function toPunchItemDto(row: PunchItemRow): PunchItemDto {
  return {
    id: row.id,
    title: row.title,
    notes: row.notes,
    status: row.status,
    doneAt: row.doneAt,
    doneBy: row.doneBy,
    createdAt: row.createdAt,
  };
}

function toSignoffDto(row: SignoffRow): HandoverSignoffDto {
  return {
    signerName: row.signerName,
    signerEmail: row.signerEmail,
    method: row.method,
    openPunchItems: row.openPunchItems,
    summarySha256: row.summarySha256,
    signedBy: row.signedBy,
    signedAt: row.signedAt,
  };
}
