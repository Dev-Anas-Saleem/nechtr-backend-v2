import { Injectable } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';

import type { Tx } from '../../database/database.service.js';
import { controllerZones, lightingControllers } from '../../database/schema/index.js';
import { CustomersService } from '../customers/customers.service.js';
import { DomainEventsService } from '../jobs/events/domain-events.service.js';
import type { ZoneRow } from './controls.mapper.js';
import type { DeviceStatus } from './providers/controller-provider.js';

/**
 * Records what a controller said about itself (or that it did not answer): online or offline,
 * firmware, each zone's state. Going offline, and coming back, are domain events the office is
 * told about. Worker side; status writes don't bump the version people edit against.
 */
@Injectable()
export class ControllerState {
  constructor(
    private readonly customers: CustomersService,
    private readonly events: DomainEventsService,
  ) {}

  /**
   * `status` null means the device did not answer. Locks the controller first, so a check and a
   * command finishing together tell the office once. Returns the connection it is in now, or null
   * for a controller no longer linked.
   */
  async applyInTx(
    tx: Tx,
    controllerId: string,
    status: DeviceStatus | null,
  ): Promise<'online' | 'offline' | null> {
    const [controller] = await tx
      .select()
      .from(lightingControllers)
      .where(eq(lightingControllers.id, controllerId))
      .for('update');

    if (controller?.status !== 'linked') {
      return null;
    }

    const now = new Date();
    const online = status?.online ?? false;
    const wasOffline = controller.connection === 'offline';
    const offlineSince = online ? null : wasOffline ? (controller.offlineSince ?? now) : now;

    await tx
      .update(lightingControllers)
      .set({
        connection: online ? 'online' : 'offline',
        lastCheckedAt: now,
        offlineSince,
        ...(online ? { lastSeenAt: status?.lastSeenAt ?? now } : {}),
        ...(status?.firmware ? { firmware: status.firmware } : {}),
      })
      .where(eq(lightingControllers.id, controller.id));

    if (online && status) {
      await this.applyZonesInTx(tx, controller.id, status, now);
    }

    if (online === wasOffline) {
      const client = (await this.customers.clientSummaries(tx, [controller.propertyId])).get(
        controller.propertyId,
      );
      const data = {
        controllerId: controller.id,
        name: controller.name,
        propertyId: controller.propertyId,
        clientName: client?.name ?? null,
        offlineSince: (online ? controller.offlineSince : offlineSince)?.toISOString() ?? '',
        linkedBy: controller.createdBy,
      };

      await this.events.publish(tx, {
        type: online ? 'controller.online' : 'controller.offline',
        projectId: controller.projectId,
        data,
      });
    }

    return online ? 'online' : 'offline';
  }

  private async applyZonesInTx(
    tx: Tx,
    controllerId: string,
    status: DeviceStatus,
    at: Date,
  ): Promise<void> {
    const zones = new Map<number, ZoneRow>(
      (
        await tx
          .select()
          .from(controllerZones)
          .where(eq(controllerZones.controllerId, controllerId))
      ).map((zone) => [zone.channel, zone]),
    );

    for (const state of status.channels) {
      const zone = zones.get(state.channel);

      if (!zone) {
        continue;
      }

      await tx
        .update(controllerZones)
        .set({
          isOn: state.on,
          level: zone.dimmable ? (state.level ?? (state.on ? 100 : 0)) : null,
          stateAt: at,
        })
        .where(
          and(eq(controllerZones.id, zone.id), eq(controllerZones.controllerId, controllerId)),
        );
    }
  }
}
