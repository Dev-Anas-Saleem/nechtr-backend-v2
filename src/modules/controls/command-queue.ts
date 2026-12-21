import { Injectable } from '@nestjs/common';

import { newId } from '../../common/ids.js';
import { RequestContext } from '../../common/request-context.js';
import type { Tx } from '../../database/database.service.js';
import {
  controllerCommands,
  type ControllerCommandKind,
  type ControllerCommandPayload,
} from '../../database/schema/index.js';
import { AuditService } from '../audit/audit.service.js';
import { JobsService } from '../jobs/jobs.service.js';
import type { CommandRow, ControllerRow } from './controls.mapper.js';

export interface CommandPayload {
  commandId: string;
  controllerId: string;
}

/**
 * Writes a command for a controller and queues its `controller.command` job in the caller's
 * transaction, and audits it. Linking (a first refresh), schedule changes (a push) and the
 * remote-control routes all send through here.
 */
@Injectable()
export class CommandQueue {
  constructor(
    private readonly audit: AuditService,
    private readonly context: RequestContext,
    private readonly jobs: JobsService,
  ) {}

  async queueInTx(
    tx: Tx,
    controller: ControllerRow,
    kind: ControllerCommandKind,
    payload: ControllerCommandPayload = {},
  ): Promise<CommandRow> {
    const id = newId();
    const job = await this.jobs.enqueue(tx, {
      type: 'controller.command',
      payload: { commandId: id, controllerId: controller.id } satisfies CommandPayload,
    });
    const [command] = await tx
      .insert(controllerCommands)
      .values({
        id,
        companyId: controller.companyId,
        controllerId: controller.id,
        kind,
        payload,
        jobId: job.id,
        requestedBy: this.context.actor?.userId ?? null,
      })
      .returning();

    await this.audit.record(tx, {
      action: 'controller.command_sent',
      targetType: 'lighting_controller',
      targetId: controller.id,
      projectId: controller.projectId,
      metadata: { commandId: id, kind, ...payload },
    });

    return command!;
  }
}
