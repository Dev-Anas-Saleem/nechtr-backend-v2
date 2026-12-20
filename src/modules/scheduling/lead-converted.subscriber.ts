import { Injectable } from '@nestjs/common';
import { and, eq, isNull, sql } from 'drizzle-orm';

import { appointments } from '../../database/schema/index.js';
import {
  OnDomainEvent,
  type DomainEvent,
  type DomainEventSubscriber,
} from '../jobs/events/domain-events.js';
import type { JobContext } from '../jobs/job-handler.js';

/**
 * When a lead becomes a client, its appointments move to the new property and project, so the
 * consultation booked for the lead shows up on the job.
 */
@Injectable()
@OnDomainEvent(['lead.converted'])
export class LeadAppointmentsMover implements DomainEventSubscriber<'lead.converted'> {
  async handle(
    event: DomainEvent<'lead.converted'>,
    ctx: JobContext,
  ): Promise<Record<string, unknown>> {
    const { leadId, propertyId, projectId } = event.data;

    if (!propertyId && !projectId) {
      return { moved: 0 };
    }

    const moved = await ctx.tenant((tx) =>
      tx
        .update(appointments)
        .set({
          propertyId: sql`coalesce(${appointments.propertyId}, ${propertyId}::uuid)`,
          projectId: sql`coalesce(${appointments.projectId}, ${projectId}::uuid)`,
          updatedAt: new Date(),
          version: sql`${appointments.version} + 1`,
        })
        .where(and(eq(appointments.leadId, leadId), isNull(appointments.projectId)))
        .returning({ id: appointments.id }),
    );

    return { moved: moved.length };
  }
}
