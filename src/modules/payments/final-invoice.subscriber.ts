import { Injectable } from '@nestjs/common';

import {
  OnDomainEvent,
  type DomainEvent,
  type DomainEventSubscriber,
} from '../jobs/events/domain-events.js';
import type { JobContext } from '../jobs/job-handler.js';
import { InvoicesService } from './invoices.service.js';

/**
 * When the client signs off the handover, drafts the final invoice for what is left of the
 * signed proposal, once. The office reviews and sends it.
 */
@Injectable()
@OnDomainEvent(['handover.completed'])
export class FinalInvoiceDrafter implements DomainEventSubscriber<'handover.completed'> {
  constructor(private readonly invoices: InvoicesService) {}

  async handle(
    event: DomainEvent<'handover.completed'>,
    ctx: JobContext,
  ): Promise<Record<string, unknown>> {
    if (!event.projectId) {
      return { drafted: false, reason: 'no project' };
    }

    const invoice = await ctx.tenant((tx) => this.invoices.draftFinalInTx(tx, event.projectId!));

    return invoice
      ? { drafted: true, invoiceId: invoice.id, totalCents: invoice.totalCents }
      : { drafted: false, reason: 'nothing left to invoice, or already drafted' };
  }
}
