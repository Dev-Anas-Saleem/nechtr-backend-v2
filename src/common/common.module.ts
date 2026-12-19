import { Global, Module } from '@nestjs/common';

import { RateLimiter } from './rate-limiter.js';
import { RedisService } from './redis.js';
import { RequestContext } from './request-context.js';

@Global()
@Module({
  providers: [RequestContext, RedisService, RateLimiter],
  exports: [RequestContext, RedisService, RateLimiter],
})
export class CommonModule {}
