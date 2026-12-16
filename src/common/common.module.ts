import { Global, Module } from '@nestjs/common';

import { RedisService } from './redis.js';
import { RequestContext } from './request-context.js';

@Global()
@Module({ providers: [RequestContext, RedisService], exports: [RequestContext, RedisService] })
export class CommonModule {}
