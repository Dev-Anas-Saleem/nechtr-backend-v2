import { Injectable } from '@nestjs/common';

import {
  OnDomainEvent,
  type DomainEvent,
  type DomainEventSubscriber,
} from '../jobs/events/domain-events.js';
import type { JobContext } from '../jobs/job-handler.js';
import { UserNotifier } from './user-notifier.js';

type Outcome = 'proposal.signed' | 'proposal.declined';

/** Tells whoever sent a proposal the moment the client signs or declines it. */
@Injectable()
@OnDomainEvent(['proposal.signed', 'proposal.declined'])
export class ProposalOutcomeNotifier implements DomainEventSubscriber<Outcome> {
  constructor(private readonly notifier: UserNotifier) {}

  async handle(event: DomainEvent<Outcome>, ctx: JobContext): Promise<Record<string, unknown>> {
    if (!event.data.sentBy) {
      return { notified: false, reason: 'no sender' };
    }

    const who = event.data.customerName ?? 'Your client';
    const words =
      event.type === 'proposal.signed'
        ? signedWords(who, event.data as DomainEvent<'proposal.signed'>['data'])
        : declinedWords(who, event.data as DomainEvent<'proposal.declined'>['data']);
    const result = await this.notifier.notify(ctx, {
      companyId: event.companyId,
      userId: event.data.sentBy,
      jobId: ctx.job.id,
      type: event.type,
      ...words,
      data: { proposalId: event.data.proposalId, projectId: event.projectId ?? '' },
    });

    return { ...result };
  }
}

function signedWords(
  who: string,
  data: DomainEvent<'proposal.signed'>['data'],
): { title: string; body: string } {
  const money = (cents: number) =>
    new Intl.NumberFormat('en-US', { style: 'currency', currency: data.currency }).format(
      cents / 100,
    );

  return {
    title: `${who} signed proposal ${data.number}`,
    body:
      `${data.optionName}, ${money(data.totalCents)}` +
      (data.depositCents > 0 ? `. Deposit due: ${money(data.depositCents)}.` : '.'),
  };
}

function declinedWords(
  who: string,
  data: DomainEvent<'proposal.declined'>['data'],
): { title: string; body: string } {
  return {
    title: `${who} declined proposal ${data.number}`,
    body: data.reason
      ? `"${data.reason}"`
      : `"${data.title}" was declined. A follow-up call may help.`,
  };
}
