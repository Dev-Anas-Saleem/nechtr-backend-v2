import { Injectable } from '@nestjs/common';
import { and, eq, isNull } from 'drizzle-orm';

import { serviceVisits } from '../../database/schema/index.js';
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

/** The client keeps the link to a visit report for two years. */
const KEEP_REPORT_MS = 2 * 365 * 86_400_000;

/** Once a visit report is ready, sends the client a link to it by email, else text. Once. */
@Injectable()
@OnDomainEvent(['document.ready'])
export class ServiceReportDelivery implements DomainEventSubscriber<'document.ready'> {
  constructor(
    private readonly projects: ProjectsService,
    private readonly customers: CustomersService,
    private readonly links: ClientLinksService,
    private readonly audit: AuditService,
  ) {}

  async handle(
    event: DomainEvent<'document.ready'>,
    ctx: JobContext,
  ): Promise<Record<string, unknown>> {
    if (event.data.kind !== 'service_report') {
      return { skipped: 'not a service report' };
    }

    return ctx.tenant(async (tx) => {
      const [visit] = await tx
        .select()
        .from(serviceVisits)
        .where(
          and(
            eq(serviceVisits.documentId, event.data.documentId),
            isNull(serviceVisits.reportSentAt),
          ),
        )
        .for('update');

      if (!visit) {
        return { skipped: 'already sent' };
      }

      if (!visit.sendReport) {
        return { skipped: 'not asked to send' };
      }

      const project = await this.projects.requireInTx(tx, visit.projectId);
      const client = (await this.customers.clientSummaries(tx, [visit.propertyId])).get(
        visit.propertyId,
      );
      const channel = client?.email ? 'email' : client?.phone ? 'sms' : null;

      if (!channel) {
        return { skipped: 'no email or phone for the client' };
      }

      const sent = await this.links.deliverInTx(tx, {
        purpose: 'document',
        documentId: event.data.documentId,
        projectId: visit.projectId,
        customerId: client?.customerId ?? null,
        title: `Your service visit report: ${project.name}`,
        intent: 'view',
        expiresAt: new Date(Date.now() + KEEP_REPORT_MS),
        channel,
      });

      await tx
        .update(serviceVisits)
        .set({ reportSentAt: new Date() })
        .where(eq(serviceVisits.id, visit.id));
      await this.audit.record(tx, {
        action: 'service_visit.report_sent',
        targetType: 'service_visit',
        targetId: visit.id,
        projectId: visit.projectId,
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
