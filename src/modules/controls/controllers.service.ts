import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';

import { AppError } from '../../common/errors/app-error.js';
import { newId } from '../../common/ids.js';
import { RequestContext } from '../../common/request-context.js';
import { DatabaseService, type Tx } from '../../database/database.service.js';
import {
  controllerCommands,
  controllerSchedules,
  controllerZones,
  lightingControllers,
} from '../../database/schema/index.js';
import { AuditService } from '../audit/audit.service.js';
import type { CreateAssetDto } from '../care/assets.dto.js';
import { AssetsService } from '../care/assets.service.js';
import { CompanySettingsService } from '../companies/company-settings.service.js';
import { CustomersService } from '../customers/customers.service.js';
import { PropertiesService } from '../customers/properties.service.js';
import { LightingPlansService } from '../plan/lighting-plans.service.js';
import { ProjectsService } from '../projects/projects.service.js';
import { CommandQueue } from './command-queue.js';
import type {
  ControllerDetailDto,
  ControllerDto,
  ControllerQueryDto,
  ControllerZoneDto,
  LinkControllerDto,
  SchedulePreviewQueryDto,
  ScheduleRunDto,
  UnlinkControllerDto,
  UpdateControllerDto,
  UpdateZoneDto,
} from './controls.dto.js';
import {
  toCommandDto,
  toControllerDto,
  toScheduleDto,
  toZoneDto,
  type ControllerRow,
  type ZoneRow,
} from './controls.mapper.js';
import { ControllerProviderError, type ClaimedDevice } from './providers/controller-provider.js';
import { ControllerProviders } from './providers/controller-providers.js';
import { previewRuns } from './schedule-preview.js';

const MAX_LIST = 500;
const RECENT_COMMANDS = 20;

/**
 * Smart controllers at clients' properties: linking one through its maker's cloud (it goes into
 * the asset register too), naming its zones and matching them to the lighting plan, and letting
 * it go. Status and remote control are in ControllerCommandsService and the worker.
 */
@Injectable()
export class ControllersService {
  private readonly logger = new Logger(ControllersService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly context: RequestContext,
    private readonly providers: ControllerProviders,
    private readonly queue: CommandQueue,
    private readonly properties: PropertiesService,
    private readonly projects: ProjectsService,
    private readonly customers: CustomersService,
    private readonly settings: CompanySettingsService,
    private readonly assets: AssetsService,
    private readonly plans: LightingPlansService,
  ) {}

  // ---- Linking ----

  /**
   * Claims the device in its maker's cloud with the pairing code, then records it, its zones and
   * (unless given) a controller in the asset register, and asks it for its state. The claim is a
   * quick call made before the transaction, so no database lock waits on the provider.
   */
  async link(propertyId: string, input: LinkControllerDto): Promise<ControllerDto> {
    const provider = this.providers.get(input.provider);
    const replay = await this.db.tenant(async (tx) => {
      if (input.id) {
        const [row] = await tx
          .select()
          .from(lightingControllers)
          .where(eq(lightingControllers.id, input.id));

        if (row) {
          if (row.propertyId !== propertyId) {
            throw AppError.conflict('id_conflict', 'This id is already used. Generate a new one.');
          }

          return this.viewInTx(tx, row);
        }
      }

      await this.checkLinkInTx(tx, propertyId, input);

      return null;
    });

    if (replay) {
      return replay;
    }

    const device = await this.call(() =>
      provider.claim({ serialNumber: input.serialNumber.trim(), pairingCode: input.pairingCode }),
    );

    return this.db.tenant(async (tx) => {
      await this.checkLinkInTx(tx, propertyId, input);

      try {
        return await this.recordLinkInTx(tx, propertyId, input, provider.label, device);
      } catch (error) {
        if (constraintOf(error) === 'lighting_controllers_device_key') {
          throw AppError.conflict(
            'controller_already_linked',
            'This controller is already linked. Unlink it there first.',
          );
        }

        throw error;
      }
    });
  }

  /** Lets the controller go. Its history stays; the maker's cloud is told after the commit. */
  async unlink(id: string, input: UnlinkControllerDto): Promise<ControllerDto> {
    const { view, device } = await this.db.tenant(async (tx) => {
      const row = await this.requireLinkedInTx(tx, id, true);
      const [after] = await tx
        .update(lightingControllers)
        .set({
          status: 'unlinked',
          unlinkedAt: new Date(),
          unlinkReason: input.reason ?? null,
          updatedAt: new Date(),
          updatedBy: this.context.requireActor().userId,
          version: sql`${lightingControllers.version} + 1`,
        })
        .where(eq(lightingControllers.id, id))
        .returning();

      await this.audit.record(tx, {
        action: 'controller.unlinked',
        targetType: 'lighting_controller',
        targetId: id,
        projectId: row.projectId,
        metadata: { propertyId: row.propertyId, reason: input.reason ?? null },
      });

      return { view: await this.viewInTx(tx, after!), device: row };
    });

    if (this.providers.has(device.provider)) {
      try {
        await this.providers.get(device.provider).release(device.externalId);
      } catch (error) {
        this.logger.warn({ err: error, controllerId: id }, 'Provider release failed');
      }
    }

    return view;
  }

  // ---- Reading ----

  async list(query: ControllerQueryDto): Promise<ControllerDto[]> {
    return this.db.tenant(async (tx) => {
      const rows = await tx
        .select()
        .from(lightingControllers)
        .where(
          and(
            eq(lightingControllers.status, query.status ?? 'linked'),
            query.connection ? eq(lightingControllers.connection, query.connection) : undefined,
          ),
        )
        .orderBy(desc(lightingControllers.linkedAt))
        .limit(MAX_LIST);

      return this.viewsInTx(tx, rows);
    });
  }

  async listForProperty(propertyId: string): Promise<ControllerDto[]> {
    return this.db.tenant(async (tx) => {
      await this.properties.requireInTx(tx, propertyId);

      const rows = await tx
        .select()
        .from(lightingControllers)
        .where(eq(lightingControllers.propertyId, propertyId))
        .orderBy(asc(lightingControllers.status), desc(lightingControllers.linkedAt));

      return this.viewsInTx(tx, rows);
    });
  }

  async get(id: string): Promise<ControllerDetailDto> {
    return this.db.tenant(async (tx) => {
      const row = await this.requireInTx(tx, id);
      const schedules = await tx
        .select()
        .from(controllerSchedules)
        .where(eq(controllerSchedules.controllerId, id))
        .orderBy(asc(controllerSchedules.createdAt), asc(controllerSchedules.id));
      const commands = await tx
        .select()
        .from(controllerCommands)
        .where(eq(controllerCommands.controllerId, id))
        .orderBy(desc(controllerCommands.createdAt), desc(controllerCommands.id))
        .limit(RECENT_COMMANDS);

      return Object.assign(await this.viewInTx(tx, row), {
        schedules: schedules.map(toScheduleDto),
        recentCommands: commands.map(toCommandDto),
      });
    });
  }

  /** When the schedules will switch over the next days, worked out here (sunset included). */
  async preview(id: string, query: SchedulePreviewQueryDto): Promise<ScheduleRunDto[]> {
    return this.db.tenant(async (tx) => {
      const row = await this.requireInTx(tx, id);
      const property = await this.properties.requireInTx(tx, row.propertyId);
      const schedules = await tx
        .select()
        .from(controllerSchedules)
        .where(and(eq(controllerSchedules.controllerId, id), eq(controllerSchedules.active, true)));

      return previewRuns({
        schedules: schedules.map(toScheduleDto),
        timeZone: row.timezone,
        location:
          property.latitude !== null && property.longitude !== null
            ? { latitude: property.latitude, longitude: property.longitude }
            : null,
        from: localDate(row.timezone),
        days: query.days ?? 7,
      });
    });
  }

  // ---- Editing ----

  async update(id: string, input: UpdateControllerDto): Promise<ControllerDto> {
    return this.db.tenant(async (tx) => {
      const before = await this.requireInTx(tx, id, true);

      if (before.version !== input.version) {
        throw AppError.versionConflict('controller', await this.viewInTx(tx, before));
      }

      const movedClock = input.timezone !== undefined && input.timezone !== before.timezone;
      const [after] = await tx
        .update(lightingControllers)
        .set({
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.timezone !== undefined ? { timezone: input.timezone } : {}),
          ...(input.notes !== undefined ? { notes: input.notes } : {}),
          ...(movedClock && before.scheduleSync !== 'none' ? { scheduleSync: 'pending' } : {}),
          updatedAt: new Date(),
          updatedBy: this.context.requireActor().userId,
          version: sql`${lightingControllers.version} + 1`,
        })
        .where(eq(lightingControllers.id, id))
        .returning();

      await this.audit.record(tx, {
        action: 'controller.updated',
        targetType: 'lighting_controller',
        targetId: id,
        projectId: before.projectId,
        before: pickAudited(before),
        after: pickAudited(after!),
      });

      // Schedules run on the controller's clock, so a new time zone goes to the device.
      if (movedClock && before.status === 'linked' && before.scheduleSync !== 'none') {
        await this.queue.queueInTx(tx, after!, 'sync_schedules');
      }

      return this.viewInTx(tx, after!);
    });
  }

  async updateZone(
    controllerId: string,
    zoneId: string,
    input: UpdateZoneDto,
  ): Promise<ControllerZoneDto> {
    return this.db.tenant(async (tx) => {
      const controller = await this.requireInTx(tx, controllerId);
      const [before] = await tx
        .select()
        .from(controllerZones)
        .where(and(eq(controllerZones.id, zoneId), eq(controllerZones.controllerId, controllerId)))
        .for('update');

      if (!before) {
        throw AppError.notFound('controller_zone');
      }

      if (before.version !== input.version) {
        throw AppError.versionConflict('zone', toZoneDto(before));
      }

      if (input.planZoneId) {
        if (!controller.projectId) {
          throw AppError.conflict(
            'project_required',
            'Link the controller to the job first; plan zones belong to its lighting plan',
          );
        }

        if (!(await this.plans.zoneInTx(tx, controller.projectId, input.planZoneId))) {
          throw new AppError(
            HttpStatus.UNPROCESSABLE_ENTITY,
            'plan_zone_not_found',
            "That zone is not on the job's lighting plan",
          );
        }
      }

      const [after] = await tx
        .update(controllerZones)
        .set({
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.planZoneId !== undefined ? { planZoneId: input.planZoneId } : {}),
          updatedAt: new Date(),
          updatedBy: this.context.requireActor().userId,
          version: sql`${controllerZones.version} + 1`,
        })
        .where(eq(controllerZones.id, zoneId))
        .returning();

      await this.audit.record(tx, {
        action: 'controller.zone_updated',
        targetType: 'lighting_controller',
        targetId: controllerId,
        projectId: controller.projectId,
        before: { name: before.name, planZoneId: before.planZoneId },
        after: { name: after!.name, planZoneId: after!.planZoneId },
        metadata: { zoneId, channel: before.channel },
      });

      return toZoneDto(after!);
    });
  }

  // ---- For this module ----

  async requireInTx(tx: Tx, id: string, forUpdate = false): Promise<ControllerRow> {
    const query = tx.select().from(lightingControllers).where(eq(lightingControllers.id, id));
    const [row] = forUpdate ? await query.for('update') : await query;

    if (!row) {
      throw AppError.notFound('controller');
    }

    return row;
  }

  /** 409 `controller_unlinked` for one that was let go. */
  async requireLinkedInTx(tx: Tx, id: string, forUpdate = false): Promise<ControllerRow> {
    const row = await this.requireInTx(tx, id, forUpdate);

    if (row.status !== 'linked') {
      throw AppError.conflict('controller_unlinked', 'This controller is no longer linked');
    }

    return row;
  }

  async viewInTx(tx: Tx, row: ControllerRow): Promise<ControllerDto> {
    return (await this.viewsInTx(tx, [row]))[0]!;
  }

  // ---- Internals ----

  private async viewsInTx(tx: Tx, rows: ControllerRow[]): Promise<ControllerDto[]> {
    if (rows.length === 0) {
      return [];
    }

    const zones = await tx
      .select()
      .from(controllerZones)
      .where(
        inArray(
          controllerZones.controllerId,
          rows.map((row) => row.id),
        ),
      );
    const clients = await this.customers.clientSummaries(
      tx,
      rows.map((row) => row.propertyId),
    );

    return rows.map((row) => toControllerDto(row, zones, clients.get(row.propertyId) ?? null));
  }

  private async checkLinkInTx(tx: Tx, propertyId: string, input: LinkControllerDto): Promise<void> {
    await this.properties.requireInTx(tx, propertyId);

    if (input.projectId) {
      const project = await this.projects.requireInTx(tx, input.projectId);

      if (project.propertyId !== propertyId) {
        throw AppError.conflict('project_wrong_property', 'That project is for another property');
      }
    }

    if (input.assetId) {
      const asset = await this.assets.requireInTx(tx, input.assetId);

      if (asset.propertyId !== propertyId) {
        throw AppError.conflict('asset_wrong_property', 'That asset is at another property');
      }

      if (asset.kind !== 'controller' || asset.status !== 'active') {
        throw new AppError(
          HttpStatus.UNPROCESSABLE_ENTITY,
          'asset_not_controller',
          'Pick an active controller from the asset register',
        );
      }
    }
  }

  private async recordLinkInTx(
    tx: Tx,
    propertyId: string,
    input: LinkControllerDto,
    providerLabel: string,
    device: ClaimedDevice,
  ): Promise<ControllerDto> {
    const { companyId } = this.context.requireTenant();
    const userId = this.context.requireActor().userId;
    const settings = await this.settings.getInTx(tx);
    const serialNumber = input.serialNumber.trim();
    const name = input.name ?? device.model ?? providerLabel;
    const asset = input.assetId
      ? await this.assets.requireInTx(tx, input.assetId)
      : await this.assets.createInTx(tx, propertyId, {
          kind: 'controller',
          name,
          serialNumber,
          ...(input.location ? { label: input.location } : {}),
          ...(input.projectId ? { projectId: input.projectId } : {}),
        } as CreateAssetDto);
    const id = input.id ?? newId();
    const [row] = await tx
      .insert(lightingControllers)
      .values({
        id,
        companyId,
        propertyId,
        projectId: input.projectId ?? asset.projectId ?? null,
        assetId: asset.id,
        provider: input.provider,
        externalId: device.externalId,
        serialNumber,
        name,
        model: device.model,
        firmware: device.firmware,
        timezone: device.timezone ?? settings.timezone,
        createdBy: userId,
        updatedBy: userId,
      })
      .returning();

    const zones: ZoneRow[] = device.channels.length
      ? await tx
          .insert(controllerZones)
          .values(
            device.channels.map((channel) => ({
              id: newId(),
              companyId,
              controllerId: id,
              channel: channel.channel,
              name: channel.name ?? `Zone ${channel.channel}`,
              dimmable: channel.dimmable,
              createdBy: userId,
              updatedBy: userId,
            })),
          )
          .returning()
      : [];

    await this.audit.record(tx, {
      action: 'controller.linked',
      targetType: 'lighting_controller',
      targetId: id,
      projectId: row!.projectId,
      after: pickAudited(row!),
      metadata: { propertyId, assetId: asset.id, zones: zones.length },
    });
    await this.queue.queueInTx(tx, row!, 'refresh');

    return this.viewInTx(tx, row!);
  }

  /** Runs a provider call, turning its failures into API errors. */
  private async call<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (error) {
      if (!(error instanceof ControllerProviderError)) {
        throw error;
      }

      switch (error.code) {
        case 'device_not_found':
        case 'invalid_pairing':
          throw new AppError(HttpStatus.UNPROCESSABLE_ENTITY, error.code, error.message);
        case 'device_offline':
          throw AppError.conflict(error.code, error.message);
        default:
          throw new AppError(HttpStatus.BAD_GATEWAY, 'provider_unavailable', error.message);
      }
    }
  }
}

function pickAudited(row: ControllerRow): Record<string, unknown> {
  return {
    provider: row.provider,
    serialNumber: row.serialNumber,
    name: row.name,
    timezone: row.timezone,
    status: row.status,
    notes: row.notes,
  };
}

/** The name of the constraint a database error broke, if any (Drizzle wraps pg errors). */
export function constraintOf(error: unknown): string | null {
  let current: unknown = error;

  for (let depth = 0; current && depth < 4; depth++) {
    const constraint = (current as { constraint?: unknown }).constraint;

    if (typeof constraint === 'string') {
      return constraint;
    }

    current = (current as { cause?: unknown }).cause;
  }

  return null;
}

/** Today in a time zone, as YYYY-MM-DD. */
function localDate(timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}
