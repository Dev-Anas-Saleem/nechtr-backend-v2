import { Module } from '@nestjs/common';

import { DomainEventsService } from './events/domain-events.service.js';
import { JobsController } from './jobs.controller.js';
import { JobsService } from './jobs.service.js';

/** Job framework, API side: enqueue jobs, read their status, publish domain events. */
@Module({
  controllers: [JobsController],
  providers: [JobsService, DomainEventsService],
  exports: [JobsService, DomainEventsService],
})
export class JobsModule {}
