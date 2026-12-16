import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import { Queue } from 'bullmq';

import { RedisService } from '../../../common/redis.js';
import { QUEUES, type QueueName } from '../job-definitions.js';

export const QUEUE_PREFIX = 'nechtr';

/** One BullMQ queue per kind of work. */
@Injectable()
export class QueueRegistry implements OnModuleDestroy {
  private readonly queues = new Map<QueueName, Queue>();

  constructor(redis: RedisService) {
    for (const name of QUEUES) {
      this.queues.set(name, new Queue(name, { connection: redis.client, prefix: QUEUE_PREFIX }));
    }
  }

  get(name: QueueName): Queue {
    const queue = this.queues.get(name);

    if (!queue) {
      throw new Error(`Unknown queue ${name}`);
    }

    return queue;
  }

  async onModuleDestroy(): Promise<void> {
    await Promise.all([...this.queues.values()].map((queue) => queue.close()));
  }
}
