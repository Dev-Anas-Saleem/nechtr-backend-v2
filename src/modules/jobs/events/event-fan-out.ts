import type { Tx } from '../../../database/database.service.js';
import { insertQueuedJob } from '../job-insert.js';
import type { DomainEvent, EventDeliveryPayload } from './domain-events.js';

/**
 * Turns one published event into one `event.deliver` job per subscriber, in the relay's
 * transaction. The idempotency key makes a second fan-out of the same event a no-op.
 */
export async function fanOutEvent(
  tx: Tx,
  event: DomainEvent,
  subscribers: readonly string[],
): Promise<number> {
  let queued = 0;

  for (const subscriber of subscribers) {
    const payload: EventDeliveryPayload = { event, subscriber };
    const job = await insertQueuedJob(tx, {
      companyId: event.companyId,
      type: 'event.deliver',
      payload: { ...payload },
      idempotencyKey: `event:${event.id}:${subscriber}`,
      requestedBy: event.actorUserId,
    });

    if (job) {
      queued++;
    }
  }

  return queued;
}
