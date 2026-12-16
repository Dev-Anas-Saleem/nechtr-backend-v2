import { Global, Module } from '@nestjs/common';
import { RequestContext } from './request-context.js';
import { RedisService } from './redis.js';

@Global()
@Module({ providers: [RequestContext, RedisService], exports: [RequestContext, RedisService] })
export class CommonModule {}
