import { Inject, Injectable, type OnModuleDestroy } from '@nestjs/common';
import { Redis } from 'ioredis';

import { APP_ENV } from '../config/config.module.js';
import type { Env } from '../config/env.js';

/** Shared Redis connection (BullMQ queues and health checks). Workers open their own blocking connections. */
@Injectable()
export class RedisService implements OnModuleDestroy {
  readonly client: Redis;

  constructor(@Inject(APP_ENV) private readonly env: Env) {
    this.client = this.createConnection();
  }

  /** BullMQ requires maxRetriesPerRequest: null on worker connections. */
  createConnection(): Redis {
    return new Redis(this.env.REDIS_URL, { maxRetriesPerRequest: null, lazyConnect: false });
  }

  async ping(): Promise<void> {
    await this.client.ping();
  }

  async onModuleDestroy(): Promise<void> {
    await this.client.quit();
  }
}
