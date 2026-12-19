import { Injectable } from '@nestjs/common';

import {
  JobHandlerFor,
  PermanentJobError,
  type JobContext,
  type JobHandler,
} from '../job-handler.js';
import type { EventDeliveryPayload } from './domain-events.js';
import { EventSubscriberRegistry } from './event-subscriber-registry.service.js';

/** Hands one domain event to one subscriber. Retries and deadlines come from the job framework. */
@Injectable()
@JobHandlerFor('event.deliver')
export class EventDeliveryHandler implements JobHandler<EventDeliveryPayload> {
  constructor(private readonly registry: EventSubscriberRegistry) {}

  async handle(ctx: JobContext<EventDeliveryPayload>): Promise<Record<string, unknown> | void> {
    const { event, subscriber } = ctx.job.payload;
    const target = this.registry.get(subscriber);

    if (!target) {
      throw new PermanentJobError('no_subscriber', `No event subscriber named ${subscriber}`);
    }

    return target.handle(event, ctx as unknown as JobContext);
  }
}
