import { Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';

import { messages } from '../../database/schema/index.js';
import {
  JobHandlerFor,
  PermanentJobError,
  type JobContext,
  type JobHandler,
} from '../jobs/job-handler.js';
import { EmailSender } from './channels/email-sender.js';
import { SmsSender } from './channels/sms-sender.js';
import type { MessageSendPayload } from './messages.service.js';

/**
 * Sends one queued email or text and records the provider's id. A message already marked sent is
 * never sent again; a crash between the provider call and the update can send it twice, which is
 * the usual at-least-once trade-off for email and SMS.
 */
@Injectable()
@JobHandlerFor('message.send')
export class MessageSendHandler implements JobHandler<MessageSendPayload> {
  constructor(
    private readonly email: EmailSender,
    private readonly sms: SmsSender,
  ) {}

  async handle(ctx: JobContext<MessageSendPayload>): Promise<Record<string, unknown>> {
    const { messageId, fromName, replyTo } = ctx.job.payload;
    const [message] = await ctx.tenant((tx) =>
      tx.select().from(messages).where(eq(messages.id, messageId)),
    );

    if (!message) {
      throw new PermanentJobError('message_not_found', `Message ${messageId} is gone`);
    }

    if (message.status === 'sent') {
      return { messageId, alreadySent: true };
    }

    const sender = message.channel === 'email' ? this.email : this.sms;
    const { providerRef } =
      message.channel === 'email'
        ? await this.email.send(
            {
              to: message.recipient,
              fromName,
              replyTo,
              subject: message.subject ?? '',
              text: message.body,
              html: message.html,
            },
            ctx.signal,
          )
        : await this.sms.send({ to: message.recipient, text: message.body }, ctx.signal);

    await ctx.tenant((tx) =>
      tx
        .update(messages)
        .set({
          status: 'sent',
          provider: sender.provider,
          providerRef,
          sentAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(messages.id, messageId)),
    );

    return { messageId, provider: sender.provider, providerRef };
  }
}
