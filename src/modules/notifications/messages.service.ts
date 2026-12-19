import { Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';

import { AppError } from '../../common/errors/app-error.js';
import { newId } from '../../common/ids.js';
import { RequestContext } from '../../common/request-context.js';
import { DatabaseService, type Tx } from '../../database/database.service.js';
import { messages, type MessageChannel, type MessageStatus } from '../../database/schema/index.js';
import { AuditService } from '../audit/audit.service.js';
import { JobsService, type JobRow } from '../jobs/jobs.service.js';
import type { MessageDto } from './messages.dto.js';

export type MessageRow = typeof messages.$inferSelect;

export interface QueueMessageInput {
  channel: MessageChannel;
  recipient: string;
  subject?: string | null;
  body: string;
  html?: string | null;
  customerId?: string | null;
  projectId?: string | null;
  clientLinkId?: string | null;
  /** Sender name shown to the client, usually the company name. */
  fromName: string;
  replyTo?: string | null;
}

export interface MessageSendPayload {
  messageId: string;
  fromName: string;
  replyTo: string | null;
}

/**
 * Email and texts to clients. Other modules queue them inside their own transaction; the worker
 * sends them (`message.send`) through SES or Twilio, with the job framework's retries.
 */
@Injectable()
export class MessagesService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly context: RequestContext,
    private readonly jobs: JobsService,
  ) {}

  async queueInTx(tx: Tx, input: QueueMessageInput): Promise<{ message: MessageRow; job: JobRow }> {
    const { companyId } = this.context.requireTenant();
    const actor = this.context.actor;
    const messageId = newId();
    const payload: MessageSendPayload = {
      messageId,
      fromName: input.fromName,
      replyTo: input.replyTo ?? null,
    };
    const job = await this.jobs.enqueue(tx, { type: 'message.send', payload: { ...payload } });
    const [message] = await tx
      .insert(messages)
      .values({
        id: messageId,
        companyId,
        channel: input.channel,
        recipient: input.recipient,
        subject: input.subject ?? null,
        body: input.body,
        html: input.html ?? null,
        customerId: input.customerId ?? null,
        projectId: input.projectId ?? null,
        clientLinkId: input.clientLinkId ?? null,
        jobId: job.id,
        createdBy: actor?.userId ?? null,
        updatedBy: actor?.userId ?? null,
      })
      .returning();

    await this.audit.record(tx, {
      action: 'message.queued',
      targetType: 'message',
      targetId: messageId,
      projectId: input.projectId ?? null,
      metadata: {
        channel: input.channel,
        recipient: input.recipient,
        customerId: input.customerId,
      },
    });

    return { message: message!, job };
  }

  async get(id: string): Promise<MessageDto> {
    return this.db.tenant(async (tx) => {
      const [row] = await tx.select().from(messages).where(eq(messages.id, id));

      if (!row) {
        throw AppError.notFound('message');
      }

      const jobs = await this.jobs.findMany(tx, row.jobId ? [row.jobId] : []);

      return toMessageDto(row, row.jobId ? jobs.get(row.jobId) : undefined);
    });
  }
}

export function toMessageDto(row: MessageRow, job?: JobRow): MessageDto {
  const status: MessageStatus =
    row.status === 'queued' && (job?.status === 'failed' || job?.status === 'cancelled')
      ? 'failed'
      : row.status;

  return {
    id: row.id,
    channel: row.channel,
    recipient: row.recipient,
    customerId: row.customerId,
    subject: row.subject,
    body: row.body,
    status,
    error:
      row.error ??
      (status === 'failed' && job?.error
        ? { code: job.error.code, message: job.error.message }
        : null),
    sentAt: row.sentAt,
    createdAt: row.createdAt,
  };
}
