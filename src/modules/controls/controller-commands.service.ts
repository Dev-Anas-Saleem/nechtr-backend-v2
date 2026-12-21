import { HttpStatus, Injectable } from '@nestjs/common';
import { desc, eq } from 'drizzle-orm';

import { AppError } from '../../common/errors/app-error.js';
import { DatabaseService, type Tx } from '../../database/database.service.js';
import {
  controllerCommands,
  controllerZones,
  type ControllerCommandPayload,
} from '../../database/schema/index.js';
import { CommandQueue } from './command-queue.js';
import { ControllersService } from './controllers.service.js';
import type { CommandQueryDto, ControllerCommandDto, SendCommandDto } from './controls.dto.js';
import { toCommandDto, type ControllerRow } from './controls.mapper.js';

/**
 * Remote control: switching zones, all on, all off, asking for the state, and (from saved
 * schedules) pushing the program. Each command is a row and a `controller.command` job queued in
 * the same transaction; the worker talks to the maker's cloud, so a slow device never holds a
 * request open. The app shows the command until it succeeds or fails.
 */
@Injectable()
export class ControllerCommandsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly queue: CommandQueue,
    private readonly controllers: ControllersService,
  ) {}

  async send(controllerId: string, input: SendCommandDto): Promise<ControllerCommandDto> {
    return this.db.tenant(async (tx) => {
      const controller = await this.controllers.requireLinkedInTx(tx, controllerId);
      const payload = await this.payloadFor(tx, controller, input);

      return toCommandDto(await this.queue.queueInTx(tx, controller, input.kind, payload));
    });
  }

  async list(controllerId: string, query: CommandQueryDto): Promise<ControllerCommandDto[]> {
    return this.db.tenant(async (tx) => {
      await this.controllers.requireInTx(tx, controllerId);

      const rows = await tx
        .select()
        .from(controllerCommands)
        .where(eq(controllerCommands.controllerId, controllerId))
        .orderBy(desc(controllerCommands.createdAt), desc(controllerCommands.id))
        .limit(query.limit ?? 50);

      return rows.map(toCommandDto);
    });
  }

  /** Checks zone changes against the controller's zones; 422 on a zone it doesn't have. */
  private async payloadFor(
    tx: Tx,
    controller: ControllerRow,
    input: SendCommandDto,
  ): Promise<ControllerCommandPayload> {
    if (input.kind === 'all_on') {
      return input.level ? { level: input.level } : {};
    }

    if (input.kind !== 'set_zones') {
      return {};
    }

    if (!input.zones?.length) {
      throw unprocessable('zones_required', 'Say which zones to switch');
    }

    const zones = new Map(
      (
        await tx
          .select()
          .from(controllerZones)
          .where(eq(controllerZones.controllerId, controller.id))
      ).map((zone) => [zone.id, zone]),
    );
    const seen = new Set<string>();

    for (const change of input.zones) {
      const zone = zones.get(change.zoneId);

      if (!zone) {
        throw unprocessable('zone_not_on_controller', 'That zone is not on this controller');
      }

      if (seen.has(change.zoneId)) {
        throw unprocessable('zone_repeated', 'Each zone once per command');
      }

      if (change.level !== undefined && !zone.dimmable) {
        throw unprocessable('zone_not_dimmable', `${zone.name} only switches on and off`);
      }

      seen.add(change.zoneId);
    }

    return {
      zones: input.zones.map((change) => ({
        zoneId: change.zoneId,
        on: change.on,
        ...(change.level !== undefined ? { level: change.level } : {}),
      })),
    };
  }
}

export function unprocessable(code: string, message: string): AppError {
  return new AppError(HttpStatus.UNPROCESSABLE_ENTITY, code, message);
}
