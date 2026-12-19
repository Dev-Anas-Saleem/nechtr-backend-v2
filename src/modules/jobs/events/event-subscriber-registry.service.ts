import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { DiscoveryService } from '@nestjs/core';

import { OnDomainEvent, type DomainEventSubscriber } from './domain-events.js';

/** Finds every provider decorated with @OnDomainEvent(...) at start-up (worker only). */
@Injectable()
export class EventSubscriberRegistry implements OnModuleInit {
  private readonly logger = new Logger(EventSubscriberRegistry.name);

  private readonly byName = new Map<string, DomainEventSubscriber>();

  private readonly byType = new Map<string, string[]>();

  constructor(private readonly discovery: DiscoveryService) {}

  onModuleInit(): void {
    for (const wrapper of this.discovery.getProviders({ metadataKey: OnDomainEvent.KEY })) {
      const types = this.discovery.getMetadataByDecorator(OnDomainEvent, wrapper);

      if (!types?.length || !wrapper.instance) {
        continue;
      }

      const name = (wrapper.instance as object).constructor.name;

      if (this.byName.has(name)) {
        throw new Error(`Two event subscribers named ${name}`);
      }

      this.byName.set(name, wrapper.instance as DomainEventSubscriber);

      for (const type of types) {
        this.byType.set(type, [...(this.byType.get(type) ?? []), name]);
      }
    }

    this.logger.log(`Event subscribers: ${[...this.byName.keys()].join(', ') || 'none'}`);
  }

  /** Subscriber names for an event type. */
  subscribersOf(type: string): string[] {
    return this.byType.get(type) ?? [];
  }

  get(name: string): DomainEventSubscriber | undefined {
    return this.byName.get(name);
  }
}
