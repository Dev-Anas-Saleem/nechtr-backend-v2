import { Injectable } from '@nestjs/common';

import { newId } from '../../../common/ids.js';
import { RequestContext } from '../../../common/request-context.js';
import type { Tx } from '../../../database/database.service.js';
import { outbox } from '../../../database/schema/index.js';
import {
  DOMAIN_EVENT_TOPIC,
  type DomainEvent,
  type DomainEventMap,
  type DomainEventType,
} from './domain-events.js';

export interface PublishInput<T extends DomainEventType> {
  type: T;
  data: DomainEventMap[T];
  projectId?: string | null;
}

/**
 * Publishes domain events through the transactional outbox. Call it with the transaction that
 * made the change: if the change rolls back, the event was never published.
 */
@Injectable()
export class DomainEventsService {
  constructor(private readonly context: RequestContext) {}

  async publish<T extends DomainEventType>(
    tx: Tx,
    input: PublishInput<T>,
  ): Promise<DomainEvent<T>> {
    const { companyId } = this.context.requireTenant();
    const event: DomainEvent<T> = {
      id: newId(),
      type: input.type,
      companyId,
      actorUserId: this.context.actor?.userId ?? null,
      projectId: input.projectId ?? null,
      occurredAt: new Date().toISOString(),
      data: input.data,
    };

    await tx.insert(outbox).values({
      id: event.id,
      companyId,
      topic: DOMAIN_EVENT_TOPIC,
      payload: { ...event },
    });

    return event;
  }
}
