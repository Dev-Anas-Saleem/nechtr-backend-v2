import { Injectable } from '@nestjs/common';
import { and, asc, eq, gt } from 'drizzle-orm';

import type { Tx } from '../../database/database.service.js';
import {
  controllerCommands,
  controllerSchedules,
  controllerZones,
  lightingControllers,
} from '../../database/schema/index.js';
import { AuditService } from '../audit/audit.service.js';
import { PropertiesService } from '../customers/properties.service.js';
import {
  JobHandlerFor,
  PermanentJobError,
  type JobContext,
  type JobHandler,
} from '../jobs/job-handler.js';
import type { CommandPayload } from './command-queue.js';
import { ControllerState } from './controller-state.js';
import type { CommandRow, ControllerRow, ScheduleRow, ZoneRow } from './controls.mapper.js';
import {
  ControllerProviderError,
  type ChannelState,
  type ControllerProvider,
  type DeviceProgram,
  type DeviceStatus,
} from './providers/controller-provider.js';
import { ControllerProviders } from './providers/controller-providers.js';

interface Loaded {
  command: CommandRow;
  controller: ControllerRow;
  zones: ZoneRow[];
}

/**
 * Sends one command to a controller through its maker's cloud and records how it went: the
 * zones' new state, the schedules synced, or why it failed. A device that doesn't answer is
 * tried again (up to the job's attempts), then the command fails and the controller shows
 * offline. A command is sent at most once successfully: a finished one is not sent again.
 */
@Injectable()
@JobHandlerFor('controller.command')
export class ControllerCommandHandler implements JobHandler<CommandPayload> {
  constructor(
    private readonly providers: ControllerProviders,
    private readonly state: ControllerState,
    private readonly properties: PropertiesService,
    private readonly audit: AuditService,
  ) {}

  async handle(ctx: JobContext<CommandPayload>): Promise<Record<string, unknown>> {
    const loaded = await ctx.tenant((tx) => this.load(tx, ctx.job.payload.commandId));

    if (!loaded) {
      return { done: false, reason: 'command not found' };
    }

    const { command, controller } = loaded;

    if (command.status !== 'queued') {
      return { done: false, reason: `already ${command.status}` };
    }

    if (controller.status !== 'linked') {
      await ctx.tenant((tx) => this.finish(tx, loaded, 'failed', 'The controller was unlinked'));

      throw new PermanentJobError('controller_unlinked', 'The controller was unlinked');
    }

    if (!this.providers.has(controller.provider)) {
      const message = `Controllers from "${controller.provider}" are not set up here`;

      await ctx.tenant((tx) => this.finish(tx, loaded, 'failed', message));

      throw new PermanentJobError('provider_not_available', message);
    }

    const provider = this.providers.get(controller.provider);

    try {
      const status = await this.send(ctx, provider, loaded);

      await ctx.tenant(async (tx) => {
        if (status) {
          await this.state.applyInTx(tx, controller.id, status);
        }

        await this.finish(tx, loaded, 'succeeded', null);
      });

      return { commandId: command.id, kind: command.kind, status: 'succeeded' };
    } catch (error) {
      const retryable = !(error instanceof ControllerProviderError) || error.retryable;

      if (retryable && ctx.job.attempt < ctx.job.maxAttempts) {
        throw error;
      }

      const message = error instanceof Error ? error.message : 'The command failed';
      const offline = error instanceof ControllerProviderError && error.code === 'device_offline';

      await ctx.tenant(async (tx) => {
        if (offline) {
          await this.state.applyInTx(tx, controller.id, null);
        }

        await this.finish(tx, loaded, 'failed', message);
      });

      throw new PermanentJobError(
        error instanceof ControllerProviderError ? error.code : 'command_failed',
        message,
      );
    }
  }

  /** Talks to the device. Returns its state after, when the call gives one. */
  private async send(
    ctx: JobContext<CommandPayload>,
    provider: ControllerProvider,
    { command, controller, zones }: Loaded,
  ): Promise<DeviceStatus | null> {
    const { signal } = ctx;

    switch (command.kind) {
      case 'refresh':
        return provider.status(controller.externalId, signal);

      case 'all_on':
      case 'all_off':
        return provider.setChannels(
          controller.externalId,
          zones.map((zone) =>
            channelState(zone, command.kind === 'all_on', command.payload.level ?? null),
          ),
          signal,
        );

      case 'set_zones': {
        const byId = new Map(zones.map((zone) => [zone.id, zone]));
        const changes = (command.payload.zones ?? []).flatMap((change) => {
          const zone = byId.get(change.zoneId);

          return zone ? [channelState(zone, change.on, change.level ?? null)] : [];
        });

        return provider.setChannels(controller.externalId, changes, signal);
      }

      case 'sync_schedules': {
        const program = await ctx.tenant((tx) => this.program(tx, controller, zones));

        await provider.pushProgram(controller.externalId, program, signal);

        return null;
      }
    }
  }

  /** The whole program the controller should run: active schedules, its clock and location. */
  private async program(
    tx: Tx,
    controller: ControllerRow,
    zones: ZoneRow[],
  ): Promise<DeviceProgram> {
    const property = await this.properties.requireInTx(tx, controller.propertyId);
    const schedules: ScheduleRow[] = await tx
      .select()
      .from(controllerSchedules)
      .where(
        and(
          eq(controllerSchedules.controllerId, controller.id),
          eq(controllerSchedules.active, true),
        ),
      )
      .orderBy(asc(controllerSchedules.createdAt), asc(controllerSchedules.id));
    const channels = new Map(zones.map((zone) => [zone.id, zone.channel]));
    const all = zones.map((zone) => zone.channel).sort((a, b) => a - b);

    return {
      timezone: controller.timezone,
      location:
        property.latitude !== null && property.longitude !== null
          ? { latitude: property.latitude, longitude: property.longitude }
          : null,
      schedules: schedules.map((schedule) => ({
        id: schedule.id,
        name: schedule.name,
        days: [...schedule.days].sort((a, b) => a - b),
        on: {
          trigger: schedule.onTrigger,
          time: schedule.onTime,
          offsetMinutes: schedule.onOffsetMinutes,
        },
        off: {
          trigger: schedule.offTrigger,
          time: schedule.offTime,
          offsetMinutes: schedule.offOffsetMinutes,
        },
        level: schedule.level,
        channels: schedule.zoneIds.length
          ? schedule.zoneIds.flatMap((id) => {
              const channel = channels.get(id);

              return channel === undefined ? [] : [channel];
            })
          : all,
      })),
    };
  }

  private async load(tx: Tx, commandId: string): Promise<Loaded | null> {
    const [command] = await tx
      .select()
      .from(controllerCommands)
      .where(eq(controllerCommands.id, commandId));

    if (!command) {
      return null;
    }

    const [controller] = await tx
      .select()
      .from(lightingControllers)
      .where(eq(lightingControllers.id, command.controllerId));
    const zones = await tx
      .select()
      .from(controllerZones)
      .where(eq(controllerZones.controllerId, command.controllerId));

    return controller ? { command, controller, zones } : null;
  }

  private async finish(
    tx: Tx,
    { command, controller }: Loaded,
    status: 'succeeded' | 'failed',
    error: string | null,
  ): Promise<void> {
    await tx
      .update(controllerCommands)
      .set({ status, error, completedAt: new Date() })
      .where(eq(controllerCommands.id, command.id));

    if (command.kind === 'sync_schedules') {
      await this.finishSync(tx, command, controller.id, status, error);
    }

    await this.audit.record(tx, {
      action: status === 'succeeded' ? 'controller.command_succeeded' : 'controller.command_failed',
      targetType: 'lighting_controller',
      targetId: controller.id,
      projectId: controller.projectId,
      metadata: { commandId: command.id, kind: command.kind, error },
    });
  }

  /** Marks the schedules synced (or not), unless a newer push is already on its way. */
  private async finishSync(
    tx: Tx,
    command: CommandRow,
    controllerId: string,
    status: 'succeeded' | 'failed',
    error: string | null,
  ): Promise<void> {
    const [newer] = await tx
      .select({ id: controllerCommands.id })
      .from(controllerCommands)
      .where(
        and(
          eq(controllerCommands.controllerId, controllerId),
          eq(controllerCommands.kind, 'sync_schedules'),
          eq(controllerCommands.status, 'queued'),
          // Ids are time-ordered (UUID v7); commands written in one transaction share created_at.
          gt(controllerCommands.id, command.id),
        ),
      )
      .limit(1);

    if (newer) {
      return;
    }

    await tx
      .update(lightingControllers)
      .set(
        status === 'succeeded'
          ? { scheduleSync: 'synced', scheduleSyncError: null, schedulesSyncedAt: new Date() }
          : { scheduleSync: 'failed', scheduleSyncError: error },
      )
      .where(eq(lightingControllers.id, controllerId));
  }
}

function channelState(zone: ZoneRow, on: boolean, level: number | null): ChannelState {
  return {
    channel: zone.channel,
    on,
    level: zone.dimmable ? (on ? (level ?? 100) : 0) : null,
  };
}
