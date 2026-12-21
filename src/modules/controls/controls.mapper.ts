import type {
  controllerCommands,
  controllerSchedules,
  controllerZones,
  lightingControllers,
} from '../../database/schema/index.js';
import type { ClientSummaryDto } from '../customers/customers.dto.js';
import type {
  ControllerCommandDto,
  ControllerDto,
  ControllerScheduleDto,
  ControllerZoneDto,
} from './controls.dto.js';

export type ControllerRow = typeof lightingControllers.$inferSelect;
export type ZoneRow = typeof controllerZones.$inferSelect;
export type ScheduleRow = typeof controllerSchedules.$inferSelect;
export type CommandRow = typeof controllerCommands.$inferSelect;

export function toZoneDto(row: ZoneRow): ControllerZoneDto {
  return {
    id: row.id,
    channel: row.channel,
    name: row.name,
    planZoneId: row.planZoneId,
    dimmable: row.dimmable,
    on: row.isOn,
    level: row.level,
    stateAt: row.stateAt,
    version: row.version,
  };
}

export function toControllerDto(
  row: ControllerRow,
  zones: ZoneRow[],
  client: ClientSummaryDto | null,
): ControllerDto {
  return {
    id: row.id,
    propertyId: row.propertyId,
    projectId: row.projectId,
    assetId: row.assetId,
    provider: row.provider,
    serialNumber: row.serialNumber,
    name: row.name,
    model: row.model,
    firmware: row.firmware,
    timezone: row.timezone,
    status: row.status,
    connection: row.connection,
    lastSeenAt: row.lastSeenAt,
    offlineSince: row.offlineSince,
    scheduleSync: row.scheduleSync,
    scheduleSyncError: row.scheduleSyncError,
    schedulesSyncedAt: row.schedulesSyncedAt,
    linkedAt: row.linkedAt,
    unlinkedAt: row.unlinkedAt,
    unlinkReason: row.unlinkReason,
    notes: row.notes,
    zones: zones
      .filter((zone) => zone.controllerId === row.id)
      .sort((a, b) => a.channel - b.channel)
      .map(toZoneDto),
    client,
    version: row.version,
  };
}

export function toScheduleDto(row: ScheduleRow): ControllerScheduleDto {
  return {
    id: row.id,
    controllerId: row.controllerId,
    name: row.name,
    active: row.active,
    days: [...row.days].sort((a, b) => a - b),
    on: { trigger: row.onTrigger, time: row.onTime, offsetMinutes: row.onOffsetMinutes },
    off: { trigger: row.offTrigger, time: row.offTime, offsetMinutes: row.offOffsetMinutes },
    level: row.level,
    zoneIds: row.zoneIds,
    version: row.version,
  };
}

export function toCommandDto(row: CommandRow): ControllerCommandDto {
  return {
    id: row.id,
    controllerId: row.controllerId,
    kind: row.kind,
    payload: { ...row.payload },
    status: row.status,
    error: row.error,
    jobId: row.jobId,
    requestedBy: row.requestedBy,
    createdAt: row.createdAt,
    completedAt: row.completedAt,
  };
}
