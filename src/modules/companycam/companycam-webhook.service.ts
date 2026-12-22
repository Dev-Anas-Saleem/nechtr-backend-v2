import { Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';

import { AppError } from '../../common/errors/app-error.js';
import { RequestContext } from '../../common/request-context.js';
import { DatabaseService } from '../../database/database.service.js';
import { companycamConnections } from '../../database/schema/index.js';
import { CompanyCamConnectionsService } from './companycam-connections.service.js';
import { CompanyCamLinksService } from './companycam-links.service.js';
import { verifyCompanyCamWebhook } from './webhook-signature.js';

export interface CompanyCamWebhookReceipt {
  received: true;
  /** Projects a sync was queued for. */
  queued: number;
}

/**
 * Takes in CompanyCam's calls about new and moved photos. The call only says "look at this
 * project": the photos are always read from CompanyCam's API by the sync job.
 */
@Injectable()
export class CompanyCamWebhookService {
  constructor(
    private readonly db: DatabaseService,
    private readonly context: RequestContext,
    private readonly connections: CompanyCamConnectionsService,
    private readonly links: CompanyCamLinksService,
  ) {}

  async receive(
    connectionId: string,
    rawBody: Buffer | undefined,
    signature: string | undefined,
  ): Promise<CompanyCamWebhookReceipt> {
    // The address names the connection; there is no company yet to scope the query to.
    const [connection] = await this.db.system((tx) =>
      tx.select().from(companycamConnections).where(eq(companycamConnections.id, connectionId)),
    );
    const token = connection && this.connections.webhookToken(connection);

    if (!token || !rawBody || !signature || !verifyCompanyCamWebhook(rawBody, signature, token)) {
      throw AppError.badRequest('invalid_signature', 'The CompanyCam signature does not match');
    }

    const event = parse(rawBody);

    if (!event?.event_type?.startsWith('photo.') || !event.payload?.project_id) {
      return { received: true, queued: 0 };
    }

    this.context.setTenant({ companyId: connection.companyId, role: null });

    return {
      received: true,
      queued: await this.links.queueForSource(String(event.payload.project_id)),
    };
  }
}

interface WebhookEvent {
  event_type?: string;
  payload?: { project_id?: string | number } | null;
}

function parse(rawBody: Buffer): WebhookEvent | null {
  try {
    return JSON.parse(rawBody.toString('utf8')) as WebhookEvent | null;
  } catch {
    return null;
  }
}
