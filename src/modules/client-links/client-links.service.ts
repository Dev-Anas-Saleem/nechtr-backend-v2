import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { isEmail } from 'class-validator';
import { and, desc, eq, isNull, sql } from 'drizzle-orm';

import { AppError } from '../../common/errors/app-error.js';
import { newId } from '../../common/ids.js';
import { RequestContext } from '../../common/request-context.js';
import { APP_ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.js';
import { DatabaseService } from '../../database/database.service.js';
import { clientLinks } from '../../database/schema/index.js';
import { AuditService } from '../audit/audit.service.js';
import { CompaniesService } from '../companies/companies.service.js';
import { CompanySettingsService } from '../companies/company-settings.service.js';
import { CustomersService } from '../customers/customers.service.js';
import { DocumentsService } from '../documents/documents.service.js';
import { DomainEventsService } from '../jobs/events/domain-events.service.js';
import { toJobDto } from '../jobs/jobs.controller.js';
import { MessagesService, toMessageDto } from '../notifications/messages.service.js';
import { signClientLinkToken, verifyClientLinkToken } from './client-link-token.js';
import type {
  ClientLinkDto,
  DocumentSentDto,
  PublicLinkDto,
  SendDocumentDto,
} from './client-links.dto.js';
import { composeDocumentMessage, toE164 } from './compose-message.js';

export type ClientLinkRow = typeof clientLinks.$inferSelect;

/**
 * Links homeowners open without signing in, and sending them by email or text. The token in the
 * URL is signed (client-link-token.ts); the row holds expiry, revocation and view counts.
 */
@Injectable()
export class ClientLinksService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly context: RequestContext,
    private readonly events: DomainEventsService,
    private readonly documents: DocumentsService,
    private readonly customers: CustomersService,
    private readonly companies: CompaniesService,
    private readonly settings: CompanySettingsService,
    private readonly messages: MessagesService,
    @Inject(APP_ENV) private readonly env: Env,
  ) {}

  /** Makes a link to a ready document and, unless the channel is `link`, sends it (audited). */
  async sendDocument(documentId: string, input: SendDocumentDto): Promise<DocumentSentDto> {
    const { companyId } = this.context.requireTenant();
    const actor = this.context.requireActor();
    const company = await this.companies.getCurrent();

    return this.db.tenant(async (tx) => {
      const document = await this.documents.requireInTx(tx, documentId);

      if ((await this.documents.statusInTx(tx, document)) !== 'ready') {
        throw AppError.conflict('document_not_ready', 'Wait until the document is ready');
      }

      const customer = document.customerId
        ? await this.customers.requireInTx(tx, document.customerId).catch(() => null)
        : null;
      const settings = await this.settings.getInTx(tx);
      const channel =
        input.channel ??
        (customer?.preferredChannel === 'sms' && customer.phone
          ? 'sms'
          : customer?.email
            ? 'email'
            : customer?.phone
              ? 'sms'
              : input.to?.includes('@')
                ? 'email'
                : input.to
                  ? 'sms'
                  : 'link');
      const recipient = channel === 'link' ? null : resolveRecipient(channel, input.to, customer);
      const expiresAt = new Date(
        Date.now() + (input.expiresInDays ?? this.env.CLIENT_LINK_TTL_DAYS) * 86_400_000,
      );
      const [link] = await tx
        .insert(clientLinks)
        .values({
          id: newId(),
          companyId,
          purpose: 'document',
          documentId,
          customerId: customer?.id ?? null,
          projectId: document.projectId,
          expiresAt,
          createdBy: actor.userId,
          updatedBy: actor.userId,
        })
        .returning();
      const url = this.urlOf(link!.id);
      let queued: Awaited<ReturnType<MessagesService['queueInTx']>> | null = null;

      if (channel !== 'link') {
        const words = composeDocumentMessage({
          channel,
          companyName: company.name,
          customerName: customer?.name ?? null,
          title: document.title,
          url,
          note: input.note ?? null,
          expiresAt,
          timezone: settings.timezone,
        });

        queued = await this.messages.queueInTx(tx, {
          channel,
          recipient: recipient!,
          subject: words.subject,
          body: words.text,
          html: words.html,
          customerId: customer?.id ?? null,
          projectId: document.projectId,
          clientLinkId: link!.id,
          fromName: company.name,
          replyTo: settings.contactEmail,
        });
      }

      await this.audit.record(tx, {
        action: 'document.sent',
        targetType: 'document',
        targetId: documentId,
        projectId: document.projectId,
        metadata: {
          linkId: link!.id,
          channel,
          recipient,
          messageId: queued?.message.id ?? null,
          expiresAt,
        },
      });
      await this.events.publish(tx, {
        type: 'document.sent',
        projectId: document.projectId,
        data: { documentId, linkId: link!.id, channel, customerId: customer?.id ?? null },
      });

      return {
        link: this.toDto(link!),
        message: queued ? toMessageDto(queued.message, queued.job) : null,
        job: queued ? toJobDto(queued.job) : null,
      };
    });
  }

  async listForDocument(documentId: string): Promise<ClientLinkDto[]> {
    return this.db.tenant(async (tx) => {
      await this.documents.requireInTx(tx, documentId);

      const rows = await tx
        .select()
        .from(clientLinks)
        .where(eq(clientLinks.documentId, documentId))
        .orderBy(desc(clientLinks.createdAt), desc(clientLinks.id));

      return rows.map((row) => this.toDto(row));
    });
  }

  /** Stops a link working at once (audited). Revoking twice is fine. */
  async revoke(id: string): Promise<ClientLinkDto> {
    const actor = this.context.requireActor();

    return this.db.tenant(async (tx) => {
      const [row] = await tx
        .update(clientLinks)
        .set({
          revokedAt: sql`coalesce(${clientLinks.revokedAt}, now())`,
          updatedAt: new Date(),
          updatedBy: actor.userId,
          version: sql`${clientLinks.version} + 1`,
        })
        .where(eq(clientLinks.id, id))
        .returning();

      if (!row) {
        throw AppError.notFound('client_link');
      }

      await this.audit.record(tx, {
        action: 'client_link.revoked',
        targetType: 'client_link',
        targetId: id,
        projectId: row.projectId,
      });

      return this.toDto(row);
    });
  }

  /**
   * A homeowner opens a link. Resolves the company from the signed token (the one deliberate
   * cross-company lookup), then works inside that company: counts the view, and on the first
   * view audits it and tells the sender through a domain event.
   */
  async open(token: string): Promise<PublicLinkDto> {
    const linkId = verifyClientLinkToken(token, this.env.CLIENT_LINK_SECRET);

    if (!linkId) {
      throw AppError.notFound('client_link');
    }

    const [found] = await this.db.system((tx) =>
      tx.select().from(clientLinks).where(eq(clientLinks.id, linkId)),
    );

    if (!found) {
      throw AppError.notFound('client_link');
    }

    if (found.revokedAt) {
      throw new AppError(HttpStatus.GONE, 'link_revoked', 'This link was turned off by the sender');
    }

    if (found.expiresAt.getTime() <= Date.now()) {
      throw new AppError(
        HttpStatus.GONE,
        'link_expired',
        'This link has expired. Ask for a new one.',
      );
    }

    this.context.setTenant({ companyId: found.companyId, role: null });

    const company = await this.companies.getCurrent();
    const settings = await this.settings.get();

    return this.db.tenant(async (tx) => {
      const document = found.documentId
        ? await this.documents.requireInTx(tx, found.documentId).catch(() => null)
        : null;

      if (!document || (await this.documents.statusInTx(tx, document)) !== 'ready') {
        throw new AppError(HttpStatus.GONE, 'link_target_gone', 'What this link showed is gone');
      }

      const [link] = await tx
        .update(clientLinks)
        .set({
          viewCount: sql`${clientLinks.viewCount} + 1`,
          firstViewedAt: sql`coalesce(${clientLinks.firstViewedAt}, now())`,
          lastViewedAt: new Date(),
        })
        .where(and(eq(clientLinks.id, linkId), isNull(clientLinks.revokedAt)))
        .returning();
      const customer = found.customerId
        ? await this.customers.requireInTx(tx, found.customerId).catch(() => null)
        : null;

      if (link?.viewCount === 1) {
        await this.audit.record(tx, {
          action: 'client_link.viewed',
          targetType: 'client_link',
          targetId: linkId,
          projectId: found.projectId,
          metadata: { documentId: document.id },
        });
        await this.events.publish(tx, {
          type: 'client_link.viewed',
          projectId: found.projectId,
          data: {
            linkId,
            documentId: document.id,
            title: document.title,
            customerName: customer?.name ?? null,
            sentBy: found.createdBy,
          },
        });
      }

      return {
        company: {
          name: company.name,
          logoUrl: settings.logoUrl,
          contactEmail: settings.contactEmail,
          contactPhone: settings.contactPhone,
          website: settings.website,
        },
        document: {
          title: document.title,
          kind: document.kind,
          pageCount: document.pageCount,
          downloadUrl: await this.documents.downloadUrl(document),
        },
        clientName: customer?.name ?? null,
        expiresAt: found.expiresAt,
      };
    });
  }

  private urlOf(linkId: string): string {
    const base = this.env.CLIENT_LINK_BASE_URL.replace(/\/+$/, '');

    return `${base}/${signClientLinkToken(linkId, this.env.CLIENT_LINK_SECRET)}`;
  }

  private toDto(row: ClientLinkRow): ClientLinkDto {
    return {
      id: row.id,
      url: this.urlOf(row.id),
      documentId: row.documentId,
      customerId: row.customerId,
      expiresAt: row.expiresAt,
      revokedAt: row.revokedAt,
      viewCount: row.viewCount,
      firstViewedAt: row.firstViewedAt,
      lastViewedAt: row.lastViewedAt,
      createdAt: row.createdAt,
    };
  }
}

function resolveRecipient(
  channel: 'email' | 'sms',
  to: string | undefined,
  customer: { email: string | null; phone: string | null } | null,
): string {
  const raw = to ?? (channel === 'email' ? customer?.email : customer?.phone);

  if (!raw) {
    throw new AppError(
      HttpStatus.UNPROCESSABLE_ENTITY,
      'recipient_missing',
      channel === 'email'
        ? 'The client has no email address. Add one or send "to".'
        : 'The client has no phone number. Add one or send "to".',
    );
  }

  if (channel === 'email') {
    if (!isEmail(raw)) {
      throw new AppError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'invalid_email',
        `${raw} is not an email address`,
      );
    }

    return raw.trim();
  }

  const phone = toE164(raw);

  if (!phone) {
    throw new AppError(
      HttpStatus.UNPROCESSABLE_ENTITY,
      'invalid_phone',
      'Texts need a full phone number, like +1 512 555 0100',
    );
  }

  return phone;
}
