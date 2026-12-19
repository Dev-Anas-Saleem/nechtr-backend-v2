import { Module } from '@nestjs/common';
import { DiscoveryModule } from '@nestjs/core';

import { EventDeliveryHandler } from './events/event-delivery.handler.js';
import { EventSubscriberRegistry } from './events/event-subscriber-registry.service.js';
import { SystemNoopHandler } from './handlers/system-noop.handler.js';
import { JobHandlerRegistry } from './worker/job-handler-registry.service.js';
import { JobRunner } from './worker/job-runner.service.js';
import { JobSweeper } from './worker/job-sweeper.service.js';
import { OutboxRelay } from './worker/outbox-relay.service.js';
import { QueueRegistry } from './worker/queue-registry.service.js';

/** Job framework, worker side. Loaded only by the worker process. */
@Module({
  imports: [DiscoveryModule],
  providers: [
    QueueRegistry,
    OutboxRelay,
    JobHandlerRegistry,
    JobRunner,
    JobSweeper,
    SystemNoopHandler,
    EventSubscriberRegistry,
    EventDeliveryHandler,
  ],
  exports: [JobRunner, JobSweeper, OutboxRelay],
})
export class JobsWorkerModule {}
