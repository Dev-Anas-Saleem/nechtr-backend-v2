import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { DiscoveryService } from '@nestjs/core';

import { getJobDefinition } from '../job-definitions.js';
import { JobHandlerFor, type JobHandler } from '../job-handler.js';

/** Finds every provider decorated with @JobHandlerFor(type) at start-up. */
@Injectable()
export class JobHandlerRegistry implements OnModuleInit {
  private readonly logger = new Logger(JobHandlerRegistry.name);

  private readonly handlers = new Map<string, JobHandler>();

  constructor(private readonly discovery: DiscoveryService) {}

  onModuleInit(): void {
    for (const wrapper of this.discovery.getProviders({ metadataKey: JobHandlerFor.KEY })) {
      const type = this.discovery.getMetadataByDecorator(JobHandlerFor, wrapper);

      if (!type || !wrapper.instance) {
        continue;
      }

      if (!getJobDefinition(type)) {
        throw new Error(`Handler for unknown job type ${type}`);
      }

      if (this.handlers.has(type)) {
        throw new Error(`Two handlers for job type ${type}`);
      }

      this.handlers.set(type, wrapper.instance as JobHandler);
    }

    this.logger.log(`Job handlers: ${[...this.handlers.keys()].join(', ') || 'none'}`);
  }

  get(type: string): JobHandler | undefined {
    return this.handlers.get(type);
  }
}
