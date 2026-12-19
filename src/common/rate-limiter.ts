import { Injectable } from '@nestjs/common';

import { AppError } from './errors/app-error.js';
import { RedisService } from './redis.js';

/**
 * Fixed-window request counting in Redis, shared by every API instance. Used on public routes,
 * where there is no signed-in user to hold responsible.
 */
@Injectable()
export class RateLimiter {
  constructor(private readonly redis: RedisService) {}

  /** Counts one hit on `key`; throws 429 `rate_limited` past `limit` hits in `windowSeconds`. */
  async hit(key: string, limit: number, windowSeconds = 60): Promise<void> {
    const window = Math.floor(Date.now() / 1000 / windowSeconds);
    const bucket = `nechtr:ratelimit:${key}:${window}`;
    const [[, count]] = (await this.redis.client
      .multi()
      .incr(bucket)
      .expire(bucket, windowSeconds + 1)
      .exec()) as [[Error | null, number], [Error | null, number]];

    if (count > limit) {
      throw new AppError(429, 'rate_limited', 'Too many requests. Try again in a minute.', {
        retryAfterSeconds: windowSeconds,
      });
    }
  }
}
