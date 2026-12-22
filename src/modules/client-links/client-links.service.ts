import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { isEmail } from 'class-validator';
import { and, desc, eq, isNull, sql } from 'drizzle-orm';

import { AppError } from '../../common/errors/app-error.js';
import { newId } from '../../common/ids.js';
import { RequestContext } from '../../common/request-context.js';
import { APP_ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.js';
import { DatabaseService, type Tx } from '../../database/database.service.js';
import { clientLinks, companies, type ClientLinkPurpose } from '../../database/schema/index.js';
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
  SendChannel,
  SendDocumentDto,
} from './client-links.dto.js';
import { composeDocumentMessage, toE164, type MessageIntent } from './compose-message.js';

export type ClientLinkRow = typeof clientLinks.$inferSelect;

type Queued = Awaited<ReturnType<MessagesService['queueInTx']>>;

export interface DeliverInput {
  purpose: ClientLinkPurpose;
  documentId: string | null;
  proposalId?: string | null;
  invoiceId?: string | null;
  projectId: string | null;
  customerId: string | null;
  /** What the message calls it. */
  title: string;
  intent: MessageIntent;
  expiresAt: Date;
  /** Send an existing link again instead of making one. */
  link?: ClientLinkRow;
  channel?: SendChannel;
  to?: string;
  note?: string;
}

export interface Delivered {
  link: ClientLinkRow;
  url: string;
  channel: SendChannel;
  recipient: string | null;
  queued: Queued | null;
}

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
    this.context.requireActor();

    return this.db.tenant(async (tx) => {
      const document = await this.documents.requireInTx(tx, documentId);

      if ((await this.documents.statusInTx(tx, document)) !== 'ready') {
        throw AppError.conflict('document_not_ready', 'Wait until the document is ready');
      }

      const sent = await this.deliverInTx(tx, {
        channel: input.channel,
        to: input.to,
        note: input.note,
        purpose: 'document',
        documentId,
        projectId: document.projectId,
        customerId: document.customerId,
        title: document.title,
        intent: 'view',
        expiresAt: new Date(
          Date.now() + (input.expiresInDays ?? this.env.CLIENT_LINK_TTL_DAYS) * 86_400_000,
        ),
      });

      await this.audit.record(tx, {
        action: 'document.sent',
        targetType: 'document',
        targetId: documentId,
        projectId: document.projectId,
        metadata: {
          linkId: sent.link.id,
          channel: sent.channel,
          recipient: sent.recipient,
          messageId: sent.queued?.message.id ?? null,
          expiresAt: sent.link.expiresAt,
        },
      });
      await this.events.publish(tx, {
        type: 'document.sent',
        projectId: document.projectId,
        data: {
          documentId,
          linkId: sent.link.id,
          channel: sent.channel,
          customerId: sent.link.customerId,
        },
      });

      return toSentDto(this.toDto(sent.link), sent.queued);
    });
  }

  /**
   * For other modules (proposals): makes a link and, unless the channel is `link`, queues the
   * email or text that carries it, in the caller's transaction. The channel defaults to the
   * client's preferred one, then email, then text. The caller audits what was sent.
   */
  async deliverInTx(tx: Tx, input: DeliverInput): Promise<Delivered> {
    const { companyId } = this.context.requireTenant();
    const userId = this.context.actor?.userId ?? null;
    const company = await this.companies.getCurrent();
    const customer = input.customerId
      ? await this.customers.requireInTx(tx, input.customerId).catch(() => null)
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
    const link =
      input.link ??
      (
        await tx
          .insert(clientLinks)
          .values({
            id: newId(),
            companyId,
            purpose: input.purpose,
            documentId: input.documentId,
            proposalId: input.proposalId ?? null,
            invoiceId: input.invoiceId ?? null,
            customerId: customer?.id ?? null,
            projectId: input.projectId,
            expiresAt: input.expiresAt,
            createdBy: userId,
            updatedBy: userId,
          })
          .returning()
      )[0]!;
    const url = this.urlOf(link.id);
    let queued: Queued | null = null;

    if (channel !== 'link') {
      const words = composeDocumentMessage({
        channel,
        companyName: company.name,
        customerName: customer?.name ?? null,
        title: input.title,
        url,
        note: input.note ?? null,
        expiresAt: link.expiresAt,
        timezone: settings.timezone,
        intent: input.intent,
      });

      queued = await this.messages.queueInTx(tx, {
        channel,
        recipient: recipient!,
        subject: words.subject,
        body: words.text,
        html: words.html,
        customerId: customer?.id ?? null,
        projectId: input.projectId,
        clientLinkId: link.id,
        fromName: company.name,
        replyTo: settings.contactEmail,
      });
    }

    return { link, url, channel, recipient, queued };
  }

  /** For proposals: turns off every link to a proposal (withdrawn or replaced). */
  async revokeForProposalInTx(tx: Tx, proposalId: string): Promise<number> {
    const rows = await tx
      .update(clientLinks)
      .set({
        revokedAt: new Date(),
        updatedAt: new Date(),
        version: sql`${clientLinks.version} + 1`,
      })
      .where(and(eq(clientLinks.proposalId, proposalId), isNull(clientLinks.revokedAt)))
      .returning({ id: clientLinks.id });

    return rows.length;
  }

  /** For invoices: turns off every link to an invoice (voided). */
  async revokeForInvoiceInTx(tx: Tx, invoiceId: string): Promise<number> {
    const rows = await tx
      .update(clientLinks)
      .set({
        revokedAt: new Date(),
        updatedAt: new Date(),
        version: sql`${clientLinks.version} + 1`,
      })
      .where(and(eq(clientLinks.invoiceId, invoiceId), isNull(clientLinks.revokedAt)))
      .returning({ id: clientLinks.id });

    return rows.length;
  }

  /** For invoices: the links to an invoice, newest first. */
  async listForInvoiceInTx(tx: Tx, invoiceId: string): Promise<ClientLinkDto[]> {
    const rows = await tx
      .select()
      .from(clientLinks)
      .where(eq(clientLinks.invoiceId, invoiceId))
      .orderBy(desc(clientLinks.createdAt), desc(clientLinks.id));

    return rows.map((row) => this.toDto(row));
  }

  /** For proposals: the links to a proposal, newest first. */
  async listForProposalInTx(tx: Tx, proposalId: string): Promise<ClientLinkDto[]> {
    const rows = await tx
      .select()
      .from(clientLinks)
      .where(eq(clientLinks.proposalId, proposalId))
      .orderBy(desc(clientLinks.createdAt), desc(clientLinks.id));

    return rows.map((row) => this.toDto(row));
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
    const found = await this.resolve(token);
    const company = await this.companies.getCurrent();
    const settings = await this.settings.get();

    return this.db.tenant(async (tx) => {
      const document = found.documentId
        ? await this.documents.requireInTx(tx, found.documentId).catch(() => null)
        : null;
      const ready = document && (await this.documents.statusInTx(tx, document)) === 'ready';

      // A proposal's PDF may still be rendering; the proposal itself is what the client signs.
      if (!ready && found.purpose === 'document') {
        throw new AppError(HttpStatus.GONE, 'link_target_gone', 'What this link showed is gone');
      }

      const customer = found.customerId
        ? await this.customers.requireInTx(tx, found.customerId).catch(() => null)
        : null;

      await this.recordViewInTx(tx, found, {
        title: document?.title ?? 'Proposal',
        customerName: customer?.name ?? null,
      });

      return {
        purpose: found.purpose,
        company: {
          name: company.name,
          logoUrl: settings.logoUrl,
          contactEmail: settings.contactEmail,
          contactPhone: settings.contactPhone,
          website: settings.website,
        },
        document:
          document && ready
            ? {
                title: document.title,
                kind: document.kind,
                pageCount: document.pageCount,
                downloadUrl: await this.documents.downloadUrl(document),
              }
            : null,
        clientName: customer?.name ?? null,
        expiresAt: found.expiresAt,
      };
    });
  }

  /**
   * For public routes: the live link a token opens, with the request now acting inside the
   * link's company. 404 for a bad token, 410 for a revoked or expired link.
   */
  async resolve(token: string): Promise<ClientLinkRow> {
    const linkId = verifyClientLinkToken(token, this.env.CLIENT_LINK_SECRET);

    if (!linkId) {
      throw AppError.notFound('client_link');
    }

    const [row] = await this.db.system((tx) =>
      tx
        .select({ link: clientLinks, companyClosedAt: companies.deletedAt })
        .from(clientLinks)
        .innerJoin(companies, eq(companies.id, clientLinks.companyId))
        .where(eq(clientLinks.id, linkId)),
    );

    if (!row) {
      throw AppError.notFound('client_link');
    }

    const found = row.link;

    if (row.companyClosedAt) {
      throw new AppError(HttpStatus.GONE, 'link_target_gone', 'This company has closed');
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

    return found;
  }

  /** Counts a view; the first one is audited and tells the sender (`client_link.viewed`). */
  async recordViewInTx(
    tx: Tx,
    found: ClientLinkRow,
    about: { title: string; customerName: string | null },
  ): Promise<void> {
    const [link] = await tx
      .update(clientLinks)
      .set({
        viewCount: sql`${clientLinks.viewCount} + 1`,
        firstViewedAt: sql`coalesce(${clientLinks.firstViewedAt}, now())`,
        lastViewedAt: new Date(),
      })
      .where(and(eq(clientLinks.id, found.id), isNull(clientLinks.revokedAt)))
      .returning();

    if (link?.viewCount !== 1) {
      return;
    }

    await this.audit.record(tx, {
      action: 'client_link.viewed',
      targetType: 'client_link',
      targetId: found.id,
      projectId: found.projectId,
      metadata: { documentId: found.documentId, proposalId: found.proposalId },
    });
    await this.events.publish(tx, {
      type: 'client_link.viewed',
      projectId: found.projectId,
      data: {
        linkId: found.id,
        documentId: found.documentId,
        title: about.title,
        customerName: about.customerName,
        sentBy: found.createdBy,
      },
    });
  }

  /** For other modules: extends a link, e.g. so a client keeps their signed copy for a year. */
  async extendInTx(tx: Tx, linkId: string, until: Date, documentId?: string): Promise<void> {
    await tx
      .update(clientLinks)
      .set({
        expiresAt: sql`greatest(${clientLinks.expiresAt}, ${until.toISOString()}::timestamptz)`,
        ...(documentId && { documentId }),
        updatedAt: new Date(),
        version: sql`${clientLinks.version} + 1`,
      })
      .where(eq(clientLinks.id, linkId));
  }

  urlOf(linkId: string): string {
    const base = this.env.CLIENT_LINK_BASE_URL.replace(/\/+$/, '');

    return `${base}/${signClientLinkToken(linkId, this.env.CLIENT_LINK_SECRET)}`;
  }

  toDto(row: ClientLinkRow): ClientLinkDto {
    return {
      id: row.id,
      url: this.urlOf(row.id),
      documentId: row.documentId,
      proposalId: row.proposalId,
      invoiceId: row.invoiceId,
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

/** The response to a send: the link, and the message and its job unless it was link only. */
export function toSentDto(link: ClientLinkDto, queued: Queued | null): DocumentSentDto {
  return {
    link,
    message: queued ? toMessageDto(queued.message, queued.job) : null,
    job: queued ? toJobDto(queued.job) : null,
  };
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
