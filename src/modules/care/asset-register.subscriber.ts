import { Injectable } from '@nestjs/common';

import {
  OnDomainEvent,
  type DomainEvent,
  type DomainEventSubscriber,
} from '../jobs/events/domain-events.js';
import type { JobContext } from '../jobs/job-handler.js';
import { AssetsService } from './assets.service.js';

/**
 * When the client signs off the handover, records the installed lighting in the property's
 * asset register (fixtures from the as-built plan, transformers from the survey), with warranty
 * dates from the day the install was completed. Building again adds nothing.
 */
@Injectable()
@OnDomainEvent(['handover.completed'])
export class AssetRegisterBuilder implements DomainEventSubscriber<'handover.completed'> {
  constructor(private readonly assets: AssetsService) {}

  async handle(
    event: DomainEvent<'handover.completed'>,
    ctx: JobContext,
  ): Promise<Record<string, unknown>> {
    if (!event.projectId) {
      return { built: false, reason: 'no project' };
    }

    const built = await ctx.tenant((tx) => this.assets.buildFromHandoverInTx(tx, event.projectId!));

    return { built: true, ...built };
  }
}
