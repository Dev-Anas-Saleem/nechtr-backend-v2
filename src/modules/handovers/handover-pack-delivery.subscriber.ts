import { Injectable } from '@nestjs/common';
import { and, eq, isNull } from 'drizzle-orm';

import { handovers } from '../../database/schema/index.js';
import { AuditService } from '../audit/audit.service.js';
import { ClientLinksService } from '../client-links/client-links.service.js';
import { CustomersService } from '../customers/customers.service.js';
import {
  OnDomainEvent,
  type DomainEvent,
  type DomainEventSubscriber,
} from '../jobs/events/domain-events.js';
import type { JobContext } from '../jobs/job-handler.js';
import { ProjectsService } from '../projects/projects.service.js';
import { HandoversService } from './handovers.service.js';

/** The client keeps the link to their handover pack for five years. */
const KEEP_PACK_MS = 5 * 365 * 86_400_000;

/**
 * Once the handover pack PDF is ready, sends the client a link to it: to the email they gave
 * when signing off, else the client's own email or phone. Sent once.
 */
@Injectable()
@OnDomainEvent(['document.ready'])
export class HandoverPackDelivery implements DomainEventSubscriber<'document.ready'> {
  constructor(
    private readonly handovers: HandoversService,
    private readonly projects: ProjectsService,
    private readonly customers: CustomersService,
    private readonly links: ClientLinksService,
    private readonly audit: AuditService,
  ) {}

  async handle(
    event: DomainEvent<'document.ready'>,
    ctx: JobContext,
  ): Promise<Record<string, unknown>> {
    if (event.data.kind !== 'handover_pack') {
      return { skipped: 'not a handover pack' };
    }

    return ctx.tenant(async (tx) => {
      const [handover] = await tx
        .select()
        .from(handovers)
        .where(and(eq(handovers.documentId, event.data.documentId), isNull(handovers.packSentAt)))
        .for('update');

      if (!handover) {
        return { skipped: 'already sent' };
      }

      if (!handover.sendPack) {
        return { skipped: 'not asked to send' };
      }

      const signoff = await this.handovers.signoffOf(tx, handover.id);
      const project = await this.projects.requireInTx(tx, handover.projectId);
      const client = project.propertyId
        ? (await this.customers.clientSummaries(tx, [project.propertyId])).get(project.propertyId)
        : undefined;
      const email = signoff?.signerEmail ?? client?.email ?? null;
      const channel = email ? 'email' : client?.phone ? 'sms' : null;

      if (!channel) {
        return { skipped: 'no email or phone for the client' };
      }

      const sent = await this.links.deliverInTx(tx, {
        purpose: 'document',
        documentId: event.data.documentId,
        projectId: handover.projectId,
        customerId: client?.customerId ?? null,
        title: `Your lighting handover pack: ${project.name}`,
        intent: 'view',
        expiresAt: new Date(Date.now() + KEEP_PACK_MS),
        channel,
        to: channel === 'email' ? email! : undefined,
      });

      await tx
        .update(handovers)
        .set({ packSentAt: new Date() })
        .where(eq(handovers.id, handover.id));
      await this.audit.record(tx, {
        action: 'handover.pack_sent',
        targetType: 'handover',
        targetId: handover.id,
        projectId: handover.projectId,
        metadata: {
          documentId: event.data.documentId,
          linkId: sent.link.id,
          channel: sent.channel,
          recipient: sent.recipient,
        },
      });

      return { sent: true, channel: sent.channel, linkId: sent.link.id };
    });
  }
}
