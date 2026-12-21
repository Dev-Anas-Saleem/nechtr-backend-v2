import { Injectable } from '@nestjs/common';
import { and, asc, eq, sql } from 'drizzle-orm';

import { AppError } from '../../common/errors/app-error.js';
import { newId } from '../../common/ids.js';
import { RequestContext } from '../../common/request-context.js';
import { DatabaseService, type Tx } from '../../database/database.service.js';
import {
  controllerSchedules,
  controllerZones,
  lightingControllers,
  type ScheduleTrigger,
} from '../../database/schema/index.js';
import { AuditService } from '../audit/audit.service.js';
import { CommandQueue } from './command-queue.js';
import { unprocessable } from './controller-commands.service.js';
import { ControllersService } from './controllers.service.js';
import type {
  ControllerScheduleDto,
  CreateScheduleDto,
  ScheduleTriggerDto,
  UpdateScheduleDto,
} from './controls.dto.js';
import { toScheduleDto, type ControllerRow, type ScheduleRow } from './controls.mapper.js';

const ALL_DAYS = [0, 1, 2, 3, 4, 5, 6];
const MAX_SCHEDULES = 20;

/**
 * Weekly lighting programs. Saved here and pushed to the controller as one program after every
 * change (a `sync_schedules` command), so the controller runs them by itself, offline too. The
 * controller shows `scheduleSync` pending until the push lands.
 */
@Injectable()
export class ControllerSchedulesService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly context: RequestContext,
    private readonly controllers: ControllersService,
    private readonly queue: CommandQueue,
  ) {}

  async list(controllerId: string): Promise<ControllerScheduleDto[]> {
    return this.db.tenant(async (tx) => {
      await this.controllers.requireInTx(tx, controllerId);

      const rows = await tx
        .select()
        .from(controllerSchedules)
        .where(eq(controllerSchedules.controllerId, controllerId))
        .orderBy(asc(controllerSchedules.createdAt), asc(controllerSchedules.id));

      return rows.map(toScheduleDto);
    });
  }

  async create(controllerId: string, input: CreateScheduleDto): Promise<ControllerScheduleDto> {
    return this.db.tenant(async (tx) => {
      const controller = await this.controllers.requireLinkedInTx(tx, controllerId, true);
      const [existing] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(controllerSchedules)
        .where(eq(controllerSchedules.controllerId, controllerId));

      if ((existing?.n ?? 0) >= MAX_SCHEDULES) {
        throw AppError.conflict('too_many_schedules', `At most ${MAX_SCHEDULES} per controller`);
      }

      await this.checkZonesInTx(tx, controllerId, input.zoneIds ?? []);

      const userId = this.context.requireActor().userId;
      const [row] = await tx
        .insert(controllerSchedules)
        .values({
          id: newId(),
          companyId: controller.companyId,
          controllerId,
          name: input.name,
          active: input.active ?? true,
          days: input.days ?? ALL_DAYS,
          ...onColumns(input.on),
          ...offColumns(input.off),
          level: input.level ?? 100,
          zoneIds: input.zoneIds ?? [],
          createdBy: userId,
          updatedBy: userId,
        })
        .returning();

      await this.audit.record(tx, {
        action: 'controller.schedule_created',
        targetType: 'lighting_controller',
        targetId: controllerId,
        projectId: controller.projectId,
        after: toAudited(row!),
        metadata: { scheduleId: row!.id },
      });
      await this.pushInTx(tx, controller);

      return toScheduleDto(row!);
    });
  }

  async update(id: string, input: UpdateScheduleDto): Promise<ControllerScheduleDto> {
    return this.db.tenant(async (tx) => {
      const before = await this.requireInTx(tx, id);
      const controller = await this.controllers.requireLinkedInTx(tx, before.controllerId, true);

      if (before.version !== input.version) {
        throw AppError.versionConflict('schedule', toScheduleDto(before));
      }

      if (input.zoneIds) {
        await this.checkZonesInTx(tx, controller.id, input.zoneIds);
      }

      const [after] = await tx
        .update(controllerSchedules)
        .set({
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.active !== undefined ? { active: input.active } : {}),
          ...(input.days !== undefined ? { days: input.days } : {}),
          ...(input.on ? onColumns(input.on) : {}),
          ...(input.off ? offColumns(input.off) : {}),
          ...(input.level !== undefined ? { level: input.level } : {}),
          ...(input.zoneIds !== undefined ? { zoneIds: input.zoneIds } : {}),
          updatedAt: new Date(),
          updatedBy: this.context.requireActor().userId,
          version: sql`${controllerSchedules.version} + 1`,
        })
        .where(eq(controllerSchedules.id, id))
        .returning();

      await this.audit.record(tx, {
        action: 'controller.schedule_updated',
        targetType: 'lighting_controller',
        targetId: controller.id,
        projectId: controller.projectId,
        before: toAudited(before),
        after: toAudited(after!),
        metadata: { scheduleId: id },
      });
      await this.pushInTx(tx, controller);

      return toScheduleDto(after!);
    });
  }

  async remove(id: string): Promise<void> {
    await this.db.tenant(async (tx) => {
      const before = await this.requireInTx(tx, id);
      const controller = await this.controllers.requireLinkedInTx(tx, before.controllerId, true);

      await tx.delete(controllerSchedules).where(eq(controllerSchedules.id, id));
      await this.audit.record(tx, {
        action: 'controller.schedule_deleted',
        targetType: 'lighting_controller',
        targetId: controller.id,
        projectId: controller.projectId,
        before: toAudited(before),
        metadata: { scheduleId: id },
      });
      await this.pushInTx(tx, controller);
    });
  }

  /** Pushes the saved program again (after the controller was reset, or a failed push). */
  async sync(controllerId: string): Promise<void> {
    await this.db.tenant(async (tx) => {
      await this.pushInTx(tx, await this.controllers.requireLinkedInTx(tx, controllerId, true));
    });
  }

  private async pushInTx(tx: Tx, controller: ControllerRow): Promise<void> {
    await tx
      .update(lightingControllers)
      .set({ scheduleSync: 'pending', scheduleSyncError: null })
      .where(eq(lightingControllers.id, controller.id));
    await this.queue.queueInTx(tx, controller, 'sync_schedules');
  }

  private async requireInTx(tx: Tx, id: string): Promise<ScheduleRow> {
    const [row] = await tx
      .select()
      .from(controllerSchedules)
      .where(eq(controllerSchedules.id, id))
      .for('update');

    if (!row) {
      throw AppError.notFound('schedule');
    }

    return row;
  }

  private async checkZonesInTx(tx: Tx, controllerId: string, zoneIds: string[]): Promise<void> {
    for (const zoneId of zoneIds) {
      const [zone] = await tx
        .select({ id: controllerZones.id })
        .from(controllerZones)
        .where(and(eq(controllerZones.id, zoneId), eq(controllerZones.controllerId, controllerId)));

      if (!zone) {
        throw unprocessable('zone_not_on_controller', 'That zone is not on this controller');
      }
    }
  }
}

type ScheduleInsert = typeof controllerSchedules.$inferInsert;

function onColumns(
  trigger: ScheduleTriggerDto,
): Pick<ScheduleInsert, 'onTrigger' | 'onTime' | 'onOffsetMinutes'> {
  const checked = checkTrigger('on', trigger);

  return { onTrigger: checked.trigger, onTime: checked.time, onOffsetMinutes: checked.offset };
}

function offColumns(
  trigger: ScheduleTriggerDto,
): Pick<ScheduleInsert, 'offTrigger' | 'offTime' | 'offOffsetMinutes'> {
  const checked = checkTrigger('off', trigger);

  return { offTrigger: checked.trigger, offTime: checked.time, offOffsetMinutes: checked.offset };
}

/** 422 when a clock time is missing, or given where an offset belongs. */
function checkTrigger(
  end: 'on' | 'off',
  trigger: ScheduleTriggerDto,
): { trigger: ScheduleTrigger; time: string | null; offset: number } {
  if (trigger.trigger === 'time' && !trigger.time) {
    throw unprocessable('time_required', `Give the ${end} time as HH:MM`);
  }

  if (trigger.trigger !== 'time' && trigger.time) {
    throw unprocessable(
      'time_not_used',
      `A ${trigger.trigger} trigger takes an offset, not a time`,
    );
  }

  if (trigger.trigger === 'time' && trigger.offsetMinutes) {
    throw unprocessable('offset_not_used', 'A clock time takes no offset');
  }

  return {
    trigger: trigger.trigger,
    time: trigger.time ?? null,
    offset: trigger.offsetMinutes ?? 0,
  };
}

function toAudited(row: ScheduleRow): Record<string, unknown> {
  const { id: _id, controllerId: _c, version: _v, ...rest } = toScheduleDto(row);

  return rest;
}
