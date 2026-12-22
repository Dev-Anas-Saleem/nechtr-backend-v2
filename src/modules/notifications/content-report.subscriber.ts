import { Inject, Injectable } from '@nestjs/common';

import { APP_ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.js';
import {
  OnDomainEvent,
  type DomainEvent,
  type DomainEventSubscriber,
} from '../jobs/events/domain-events.js';
import type { JobContext } from '../jobs/job-handler.js';
import { EmailSender } from './channels/email-sender.js';
import { UserNotifier } from './user-notifier.js';

/**
 * Emails Nechtr support about each new report, so harmful content is looked at quickly. Only ids
 * and the reason: the picture and the reporter's words are seen in the admin app, where looking
 * is audited.
 */
@Injectable()
@OnDomainEvent(['content_report.created'])
export class ContentReportAlert implements DomainEventSubscriber<'content_report.created'> {
  constructor(
    private readonly email: EmailSender,
    @Inject(APP_ENV) private readonly env: Env,
  ) {}

  async handle(
    event: DomainEvent<'content_report.created'>,
    ctx: JobContext,
  ): Promise<Record<string, unknown>> {
    const { reportId, reason, targetType } = event.data;
    const words = reason.replaceAll('_', ' ');
    const sent = await this.email.send(
      {
        to: this.env.SUPPORT_EMAIL,
        fromName: 'Content reports',
        replyTo: null,
        subject: `AI ${targetType} reported: ${words}`,
        text: [
          `Someone reported an AI ${targetType}. Reason: ${words}.`,
          `Review it in the admin app, report ${reportId}, or with GET /v1/admin/content-reports/${reportId}.`,
        ].join('\n\n'),
        html: null,
      },
      ctx.signal,
    );

    return { ...sent };
  }
}

/** Tells the person who reported something what came of it. */
@Injectable()
@OnDomainEvent(['content_report.resolved'])
export class ContentReportOutcomeNotifier implements DomainEventSubscriber<'content_report.resolved'> {
  constructor(private readonly notifier: UserNotifier) {}

  async handle(
    event: DomainEvent<'content_report.resolved'>,
    ctx: JobContext,
  ): Promise<Record<string, unknown>> {
    const { reportId, outcome, targetType, targetId, reportedBy } = event.data;

    if (!reportedBy) {
      return { notified: false, reason: 'no reporter' };
    }

    const result = await this.notifier.notify(ctx, {
      companyId: event.companyId,
      userId: reportedBy,
      jobId: ctx.job.id,
      type: event.type,
      title: `We reviewed your report`,
      body:
        outcome === 'removed'
          ? `The ${targetType} you reported was taken down. Thank you for telling us.`
          : `We looked at the ${targetType} you reported and it stays up. Thank you for telling us.`,
      data: {
        reportId,
        projectId: event.projectId ?? '',
        [targetType === 'render' ? 'renderId' : 'videoId']: targetId,
      },
    });

    return { ...result };
  }
}
