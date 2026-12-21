import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, gte, inArray, lt, max, ne, or, sql, type SQL } from 'drizzle-orm';

import { AppError } from '../../common/errors/app-error.js';
import { decodeCursor, toPage } from '../../common/http/cursor.js';
import { newId } from '../../common/ids.js';
import { RequestContext } from '../../common/request-context.js';
import { APP_ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.js';
import { DatabaseService, type Tx } from '../../database/database.service.js';
import {
  invoices,
  payments,
  type InvoiceKind,
  type PaymentMethod,
  type PaymentStatus,
} from '../../database/schema/index.js';
import { AuditService } from '../audit/audit.service.js';
import type { ClientLinkDto, SendDocumentDto } from '../client-links/client-links.dto.js';
import { ClientLinksService, toSentDto } from '../client-links/client-links.service.js';
import { CompanySettingsService } from '../companies/company-settings.service.js';
import type { ClientSummaryDto } from '../customers/customers.dto.js';
import { CustomersService } from '../customers/customers.service.js';
import { DocumentsService } from '../documents/documents.service.js';
import { DomainEventsService } from '../jobs/events/domain-events.service.js';
import { ProjectsService } from '../projects/projects.service.js';
import { formatMoney } from '../proposals/money.js';
import { ProposalsService, viewStatus } from '../proposals/proposals.service.js';
import {
  invoiceViewStatus,
  proposalInvoiceAmount,
  totalsOf,
  type InvoiceViewStatus,
} from './invoice-math.js';
import type {
  CreateInvoiceDto,
  InvoiceDto,
  InvoiceFromProposalDto,
  InvoicePageDto,
  InvoiceQueryDto,
  InvoiceSentDto,
  PaymentDto,
  RecordPaymentDto,
  UpdateInvoiceDto,
  VoidInvoiceDto,
} from './payments.dto.js';

export type InvoiceRow = typeof invoices.$inferSelect;
export type PaymentRow = typeof payments.$inferSelect;

const FIRST_NUMBER = 1001;
const DAY_MS = 86_400_000;

/** A Stripe Checkout session, as webhooks deliver it (only what Nechtr reads). */
export interface StripeCheckoutSessionObject {
  id: string;
  mode?: string;
  amount_total?: number | null;
  currency?: string | null;
  payment_status?: string;
  payment_intent?: string | { id: string } | null;
  metadata?: Record<string, string> | null;
}

/** A Stripe charge from `charge.refunded`. */
export interface StripeChargeObject {
  id: string;
  payment_intent?: string | { id: string } | null;
  amount_refunded?: number;
  refunded?: boolean;
}

export type CheckoutOutcome = 'completed' | 'async_succeeded' | 'async_failed';

/**
 * Invoices to clients and the payments on them. Usually the deposit and the balance of a signed
 * proposal; any other bill can be written by hand. A draft is frozen and numbered when issued,
 * then sent to the client through a secure link where they can pay online (see
 * PublicInvoicesService). Payments come in by webhook or are recorded by the office.
 */
@Injectable()
export class InvoicesService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly context: RequestContext,
    private readonly events: DomainEventsService,
    private readonly projects: ProjectsService,
    private readonly proposals: ProposalsService,
    private readonly customers: CustomersService,
    private readonly settings: CompanySettingsService,
    private readonly documents: DocumentsService,
    private readonly links: ClientLinksService,
    @Inject(APP_ENV) private readonly env: Env,
  ) {}

  // ---- Writing invoices ----

  async create(projectId: string, input: CreateInvoiceDto): Promise<InvoiceDto> {
    return this.db.tenant(async (tx) => {
      const project = await this.projects.requireInTx(tx, projectId);
      const taxRatePercent = input.taxRatePercent ?? 0;
      const created = await this.insertInTx(tx, {
        projectId,
        propertyId: project.propertyId,
        proposalId: null,
        kind: input.kind,
        title: input.title ?? `Invoice: ${project.name}`,
        taxRatePercent,
        ...totalsOf(input.lines, taxRatePercent),
        notes: input.notes ?? null,
        dueOn: input.dueOn ?? null,
        allowOnlinePayment: input.allowOnlinePayment ?? true,
      });

      return this.toDtoInTx(tx, created);
    });
  }

  /**
   * The deposit, a progress payment or the balance of a signed proposal, at the price the client
   * signed for. Proposal prices already include tax, so these invoices carry none of their own.
   */
  async createFromProposal(projectId: string, input: InvoiceFromProposalDto): Promise<InvoiceDto> {
    return this.db.tenant(async (tx) =>
      this.toDtoInTx(tx, await this.createFromProposalInTx(tx, projectId, input)),
    );
  }

  /** `createFromProposal` inside the caller's transaction (the worker drafts final invoices). */
  async createFromProposalInTx(
    tx: Tx,
    projectId: string,
    input: InvoiceFromProposalDto,
  ): Promise<InvoiceRow> {
    const project = await this.projects.requireInTx(tx, projectId);
    const proposal = await this.proposals.requireInTx(tx, input.proposalId, true);

    if (proposal.projectId !== projectId) {
      throw AppError.notFound('proposal');
    }

    if (viewStatus(proposal) !== 'signed') {
      throw AppError.conflict(
        'proposal_not_signed',
        'Only a signed proposal can be invoiced from. Write an invoice by hand instead.',
      );
    }

    const option = (await this.proposals.optionsOf(tx, proposal.id)).find(
      (candidate) => candidate.id === proposal.acceptedOptionId,
    );

    if (!option?.price) {
      throw AppError.notFound('option');
    }

    const invoiced = await tx
      .select({ kind: invoices.kind, totalCents: invoices.totalCents })
      .from(invoices)
      .where(and(eq(invoices.proposalId, proposal.id), ne(invoices.status, 'void')));
    const amount = proposalInvoiceAmount(
      {
        totalCents: option.price.totalCents,
        depositCents: option.price.depositCents,
        invoiced,
      },
      input.kind,
      input.amountCents,
    );

    if ('code' in amount) {
      throw AppError.conflict(amount.code, amount.reason);
    }

    const money = (cents: number) => formatMoney(cents, proposal.currency);
    const invoicedCents = invoiced.reduce((sum, row) => sum + row.totalCents, 0);
    const what = `proposal ${proposal.number}, ${option.name}`;
    const description =
      input.kind === 'deposit'
        ? `Deposit to start the work (${what})`
        : input.kind === 'progress'
          ? `Progress payment (${what})`
          : invoicedCents > 0
            ? `Balance of ${money(option.price.totalCents)} (${what}), less ${money(invoicedCents)} invoiced before`
            : `Lighting installation (${what})`;
    const titles: Record<typeof input.kind, string> = {
      deposit: 'Deposit',
      progress: 'Progress payment',
      final: invoicedCents > 0 ? 'Final payment' : 'Invoice',
    };
    const created = await this.insertInTx(tx, {
      projectId,
      propertyId: project.propertyId,
      proposalId: proposal.id,
      kind: input.kind,
      title: `${titles[input.kind]}: ${proposal.title}`,
      taxRatePercent: 0,
      ...totalsOf([{ description, quantity: 1, unitPriceCents: amount.amountCents }], 0),
      notes: input.notes ?? 'Prices include tax as quoted in the signed proposal.',
      dueOn: input.dueOn ?? null,
      allowOnlinePayment: true,
    });

    return created;
  }

  /**
   * For supplier orders: whether the deposit of the project's signed proposal is paid. Counts
   * every payment on the proposal's invoices, so a deposit paid on a larger invoice counts too.
   * Nothing is due when no proposal is signed or the signed option asks for no deposit.
   */
  async depositStatusInTx(
    tx: Tx,
    projectId: string,
  ): Promise<{ due: boolean; paid: boolean; depositCents: number; paidCents: number }> {
    const signed = await this.proposals.signedForProjectInTx(tx, projectId);
    const depositCents = signed?.option.price?.depositCents ?? 0;

    if (!signed || depositCents <= 0) {
      return { due: false, paid: true, depositCents: 0, paidCents: 0 };
    }

    const [row] = await tx
      .select({ paid: sql<number>`coalesce(sum(${invoices.amountPaidCents}), 0)::int` })
      .from(invoices)
      .where(and(eq(invoices.proposalId, signed.proposal.id), ne(invoices.status, 'void')));
    const paidCents = row?.paid ?? 0;

    return { due: true, paid: paidCents >= depositCents, depositCents, paidCents };
  }

  /**
   * For handovers: drafts the final invoice for what is left of the signed proposal, once. Does
   * nothing when no proposal is signed, nothing is left to bill, or a final invoice exists.
   */
  async draftFinalInTx(tx: Tx, projectId: string): Promise<InvoiceRow | null> {
    const signed = await this.proposals.signedForProjectInTx(tx, projectId);

    if (!signed?.option.price) {
      return null;
    }

    const existing = await tx
      .select({ kind: invoices.kind, totalCents: invoices.totalCents })
      .from(invoices)
      .where(and(eq(invoices.proposalId, signed.proposal.id), ne(invoices.status, 'void')));
    const invoicedCents = existing.reduce((sum, row) => sum + row.totalCents, 0);

    if (
      existing.some((row) => row.kind === 'final') ||
      invoicedCents >= signed.option.price.totalCents
    ) {
      return null;
    }

    return this.createFromProposalInTx(tx, projectId, {
      proposalId: signed.proposal.id,
      kind: 'final',
    });
  }

  /**
   * For service plans: drafts an `other` invoice with the given lines on a project, for the
   * office to review and send. Works in the worker too (renewals).
   */
  async draftInTx(
    tx: Tx,
    projectId: string,
    input: {
      title: string;
      lines: Array<{ description: string; quantity: number; unitPriceCents: number }>;
      taxRatePercent: number;
      notes?: string | null;
      dueOn?: string | null;
    },
  ): Promise<InvoiceRow> {
    const project = await this.projects.requireInTx(tx, projectId);

    return this.insertInTx(tx, {
      projectId,
      propertyId: project.propertyId,
      proposalId: null,
      kind: 'other',
      title: input.title,
      taxRatePercent: input.taxRatePercent,
      ...totalsOf(input.lines, input.taxRatePercent),
      notes: input.notes ?? null,
      dueOn: input.dueOn ?? null,
      allowOnlinePayment: true,
    });
  }

  async update(id: string, input: UpdateInvoiceDto): Promise<InvoiceDto> {
    const actor = this.context.requireActor();

    return this.db.tenant(async (tx) => {
      const before = await this.requireInTx(tx, id, true);

      if (before.version !== input.version) {
        throw AppError.versionConflict('invoice', await this.toDtoInTx(tx, before));
      }

      this.requireDraft(before);

      if (input.lines && before.proposalId) {
        throw AppError.conflict(
          'proposal_invoice_lines_fixed',
          'The amount of a proposal invoice comes from the signed proposal. Void it and make another.',
        );
      }

      const taxRatePercent = input.taxRatePercent ?? before.taxRatePercent;
      const totals = input.lines
        ? totalsOf(input.lines, taxRatePercent)
        : totalsOf(before.lines, taxRatePercent);
      const [after] = await tx
        .update(invoices)
        .set({
          title: input.title ?? before.title,
          taxRatePercent,
          ...totals,
          notes: input.notes === undefined ? before.notes : input.notes,
          dueOn: input.dueOn === undefined ? before.dueOn : input.dueOn,
          allowOnlinePayment: input.allowOnlinePayment ?? before.allowOnlinePayment,
          updatedAt: new Date(),
          updatedBy: actor.userId,
          version: sql`${invoices.version} + 1`,
        })
        .where(eq(invoices.id, id))
        .returning();

      await this.audit.record(tx, {
        action: 'invoice.updated',
        targetType: 'invoice',
        targetId: id,
        projectId: before.projectId,
        before: audited(before),
        after: audited(after!),
      });

      return this.toDtoInTx(tx, after!);
    });
  }

  async remove(id: string): Promise<void> {
    await this.db.tenant(async (tx) => {
      const invoice = await this.requireInTx(tx, id, true);

      if (invoice.status !== 'draft') {
        throw AppError.conflict(
          'invoice_not_draft',
          'Only a draft can be deleted. Void an issued invoice instead.',
        );
      }

      await tx.delete(invoices).where(eq(invoices.id, id));
      await this.audit.record(tx, {
        action: 'invoice.deleted',
        targetType: 'invoice',
        targetId: id,
        projectId: invoice.projectId,
        before: audited(invoice),
      });
    });
  }

  // ---- Issuing, sending, voiding ----

  /** Numbers and freezes a draft, and starts its PDF. */
  async issue(id: string): Promise<InvoiceDto> {
    return this.db.tenant(async (tx) => {
      const issued = await this.issueInTx(tx, await this.requireInTx(tx, id, true));

      return this.toDtoInTx(tx, issued);
    });
  }

  /** Sends the invoice to the client as a secure link (issuing a draft first). */
  async send(id: string, input: SendDocumentDto): Promise<InvoiceSentDto> {
    return this.db.tenant(async (tx) => {
      let invoice = await this.requireInTx(tx, id, true);

      if (invoice.status === 'draft') {
        invoice = await this.issueInTx(tx, invoice);
      }

      if (invoice.status !== 'open') {
        throw AppError.conflict(
          'invoice_not_sendable',
          invoice.status === 'paid' ? 'This invoice is already paid' : 'This invoice is void',
        );
      }

      const now = Date.now();
      const sent = await this.links.deliverInTx(tx, {
        purpose: 'invoice',
        documentId: invoice.documentId,
        invoiceId: invoice.id,
        projectId: invoice.projectId,
        customerId: invoice.customerId,
        title: `Invoice ${invoice.number}: ${invoice.title}`,
        intent: 'pay',
        channel: input.channel,
        to: input.to,
        note: input.note,
        expiresAt: new Date(
          now + (input.expiresInDays ?? Math.max(this.env.CLIENT_LINK_TTL_DAYS, 90)) * DAY_MS,
        ),
      });

      await this.audit.record(tx, {
        action: 'invoice.sent',
        targetType: 'invoice',
        targetId: id,
        projectId: invoice.projectId,
        metadata: {
          number: invoice.number,
          linkId: sent.link.id,
          channel: sent.channel,
          recipient: sent.recipient,
          messageId: sent.queued?.message.id ?? null,
        },
      });

      const delivered = toSentDto(this.links.toDto(sent.link), sent.queued);

      return {
        link: delivered.link,
        message: delivered.message,
        job: delivered.job,
        invoice: await this.toDtoInTx(tx, invoice),
      };
    });
  }

  async listLinks(id: string): Promise<ClientLinkDto[]> {
    return this.db.tenant(async (tx) => {
      await this.requireInTx(tx, id);

      return this.links.listForInvoiceInTx(tx, id);
    });
  }

  /** Cancels an issued invoice that has no payments, and turns off its links. */
  async void(id: string, input: VoidInvoiceDto): Promise<InvoiceDto> {
    const actor = this.context.requireActor();

    return this.db.tenant(async (tx) => {
      const invoice = await this.requireInTx(tx, id, true);

      if (invoice.status === 'draft') {
        throw AppError.conflict('invoice_not_issued', 'Delete a draft instead of voiding it');
      }

      if (invoice.status === 'void') {
        return this.toDtoInTx(tx, invoice);
      }

      const counted = await tx
        .select({ id: payments.id })
        .from(payments)
        .where(and(eq(payments.invoiceId, id), inArray(payments.status, ['pending', 'succeeded'])));

      if (counted.length > 0) {
        throw AppError.conflict(
          'invoice_has_payments',
          'This invoice has payments. Refund them before voiding it.',
        );
      }

      const now = new Date();
      const [voided] = await tx
        .update(invoices)
        .set({
          status: 'void',
          voidedAt: now,
          voidReason: input.reason ?? null,
          updatedAt: now,
          updatedBy: actor.userId,
          version: sql`${invoices.version} + 1`,
        })
        .where(eq(invoices.id, id))
        .returning();
      const revoked = await this.links.revokeForInvoiceInTx(tx, id);

      await this.audit.record(tx, {
        action: 'invoice.voided',
        targetType: 'invoice',
        targetId: id,
        projectId: invoice.projectId,
        metadata: { number: invoice.number, reason: input.reason ?? null, linksRevoked: revoked },
      });

      return this.toDtoInTx(tx, voided!);
    });
  }

  // ---- Payments ----

  /** A check, cash or other payment the office received. */
  async recordPayment(id: string, input: RecordPaymentDto): Promise<InvoiceDto> {
    const { companyId } = this.context.requireTenant();
    const actor = this.context.requireActor();

    return this.db.tenant(async (tx) => {
      const invoice = await this.requireInTx(tx, id, true);

      if (invoice.status !== 'open') {
        throw AppError.conflict(
          'invoice_not_open',
          invoice.status === 'draft'
            ? 'Issue the invoice before recording a payment'
            : `This invoice is ${invoice.status}`,
        );
      }

      const balance = invoice.totalCents - invoice.amountPaidCents;

      if (input.amountCents > balance) {
        throw new AppError(
          HttpStatus.UNPROCESSABLE_ENTITY,
          'payment_exceeds_balance',
          `Only ${formatMoney(balance, invoice.currency)} is still owed on this invoice`,
          { balanceCents: balance },
        );
      }

      const receivedAt = input.receivedAt ? new Date(input.receivedAt) : new Date();

      if (receivedAt.getTime() > Date.now() + 60_000) {
        throw new AppError(
          HttpStatus.UNPROCESSABLE_ENTITY,
          'received_in_future',
          'A payment cannot be received in the future',
        );
      }

      const [payment] = await tx
        .insert(payments)
        .values({
          id: newId(),
          companyId,
          invoiceId: id,
          amountCents: input.amountCents,
          currency: invoice.currency,
          method: input.method,
          status: 'succeeded',
          reference: input.reference ?? null,
          note: input.note ?? null,
          receivedAt,
          createdBy: actor.userId,
          updatedBy: actor.userId,
        })
        .returning();

      await this.audit.record(tx, {
        action: 'payment.recorded',
        targetType: 'payment',
        targetId: payment!.id,
        projectId: invoice.projectId,
        metadata: {
          invoiceId: id,
          number: invoice.number,
          amountCents: input.amountCents,
          method: input.method,
          reference: input.reference ?? null,
        },
      });
      await this.publishPayment(tx, invoice, payment!);

      return this.toDtoInTx(tx, await this.refreshTotalsInTx(tx, id));
    });
  }

  /**
   * From Stripe webhooks: a Checkout session for one of the company's invoices finished
   * (`completed`, paid now or clearing), or a bank payment cleared or failed. Records or updates
   * the payment by its session id, so redelivered events change nothing.
   */
  async applyCheckoutInTx(
    tx: Tx,
    session: StripeCheckoutSessionObject,
    outcome: CheckoutOutcome,
  ): Promise<Record<string, unknown>> {
    const invoiceId = session.metadata?.invoiceId;

    if (session.mode !== 'payment' || !invoiceId) {
      return { ignored: true, reason: 'not an invoice payment' };
    }

    const invoice = await this.findInTx(tx, invoiceId, true);

    if (!invoice || !session.amount_total) {
      return { ignored: true, reason: 'invoice not found' };
    }

    const status: PaymentStatus =
      outcome === 'async_failed'
        ? 'failed'
        : outcome === 'async_succeeded' || session.payment_status === 'paid'
          ? 'succeeded'
          : 'pending';
    // A session that clears later is a bank payment; one paid at once is (almost always) a card.
    const method: PaymentMethod =
      outcome === 'completed' && session.payment_status === 'paid' ? 'card' : 'us_bank_account';
    const [existing] = await tx
      .select()
      .from(payments)
      .where(eq(payments.stripeCheckoutSessionId, session.id));

    if (existing && (existing.status === status || existing.status !== 'pending')) {
      // Already recorded, or already final: nothing moves backwards.
      return { paymentId: existing.id, unchanged: true };
    }

    const now = new Date();
    const values = {
      status,
      method: existing?.method ?? method,
      failureMessage: status === 'failed' ? 'The bank payment did not go through' : null,
      updatedAt: now,
      version: sql`${payments.version} + 1`,
    };
    const [payment] = existing
      ? await tx.update(payments).set(values).where(eq(payments.id, existing.id)).returning()
      : await tx
          .insert(payments)
          .values({
            id: newId(),
            companyId: invoice.companyId,
            invoiceId: invoice.id,
            amountCents: session.amount_total,
            currency: (session.currency ?? invoice.currency).toUpperCase(),
            method,
            status,
            stripeCheckoutSessionId: session.id,
            stripePaymentIntentId: idOf(session.payment_intent),
            platformFeeCents: Number(session.metadata?.platformFeeCents ?? 0) || 0,
            receivedAt: now,
            failureMessage: values.failureMessage,
          })
          .returning();

    await this.audit.record(tx, {
      action: `payment.${status === 'succeeded' ? 'received' : status}`,
      targetType: 'payment',
      targetId: payment!.id,
      projectId: invoice.projectId,
      metadata: {
        invoiceId: invoice.id,
        number: invoice.number,
        amountCents: payment!.amountCents,
        method: payment!.method,
        stripeCheckoutSessionId: session.id,
      },
    });

    if (status === 'succeeded') {
      await this.publishPayment(tx, invoice, payment!);
    }

    const after = await this.refreshTotalsInTx(tx, invoice.id);

    return { paymentId: payment!.id, status, invoiceStatus: after.status };
  }

  /** From `charge.refunded`: marks the payment refunded (fully or in part). */
  async applyRefundInTx(tx: Tx, charge: StripeChargeObject): Promise<Record<string, unknown>> {
    const paymentIntentId = idOf(charge.payment_intent);

    if (!paymentIntentId) {
      return { ignored: true, reason: 'no payment intent' };
    }

    const [payment] = await tx
      .select()
      .from(payments)
      .where(eq(payments.stripePaymentIntentId, paymentIntentId));

    if (!payment) {
      return { ignored: true, reason: 'payment not found' };
    }

    const refundedCents = Math.min(charge.amount_refunded ?? 0, payment.amountCents);

    if (refundedCents <= payment.refundedCents) {
      return { paymentId: payment.id, unchanged: true };
    }

    await tx
      .update(payments)
      .set({
        refundedCents,
        status: refundedCents >= payment.amountCents ? 'refunded' : payment.status,
        updatedAt: new Date(),
        version: sql`${payments.version} + 1`,
      })
      .where(eq(payments.id, payment.id));

    const invoice = await this.refreshTotalsInTx(tx, payment.invoiceId);

    await this.audit.record(tx, {
      action: 'payment.refunded',
      targetType: 'payment',
      targetId: payment.id,
      projectId: invoice.projectId,
      metadata: { invoiceId: invoice.id, number: invoice.number, refundedCents },
    });

    return { paymentId: payment.id, refundedCents, invoiceStatus: invoice.status };
  }

  // ---- Reading ----

  async listForProject(projectId: string): Promise<InvoiceDto[]> {
    return this.db.tenant(async (tx) => {
      await this.projects.requireInTx(tx, projectId);
      const rows = await tx
        .select()
        .from(invoices)
        .where(eq(invoices.projectId, projectId))
        .orderBy(asc(invoices.createdAt), asc(invoices.id));

      return this.toDtosInTx(tx, rows);
    });
  }

  /** Every invoice of the company, newest first, for the office's receivables list. */
  async list(query: InvoiceQueryDto): Promise<InvoicePageDto> {
    const { companyId } = this.context.requireTenant();
    const today = new Date().toISOString().slice(0, 10);
    const filters: SQL[] = [eq(invoices.companyId, companyId)];

    if (query.projectId) {
      filters.push(eq(invoices.projectId, query.projectId));
    }

    const byStatus: Record<InvoiceViewStatus, SQL> = {
      draft: eq(invoices.status, 'draft'),
      paid: eq(invoices.status, 'paid'),
      void: eq(invoices.status, 'void'),
      overdue: and(eq(invoices.status, 'open'), lt(invoices.dueOn, today))!,
      partially_paid: and(
        eq(invoices.status, 'open'),
        sql`${invoices.amountPaidCents} > 0`,
        or(sql`${invoices.dueOn} IS NULL`, gte(invoices.dueOn, today)),
      )!,
      open: and(
        eq(invoices.status, 'open'),
        eq(invoices.amountPaidCents, 0),
        or(sql`${invoices.dueOn} IS NULL`, gte(invoices.dueOn, today)),
      )!,
    };

    if (query.status) {
      filters.push(byStatus[query.status]);
    }

    if (query.cursor) {
      const { at, id } = decodeCursor(query.cursor);

      filters.push(
        or(lt(invoices.createdAt, at), and(eq(invoices.createdAt, at), lt(invoices.id, id)))!,
      );
    }

    return this.db.tenant(async (tx) => {
      const rows = await tx
        .select()
        .from(invoices)
        .where(and(...filters))
        .orderBy(desc(invoices.createdAt), desc(invoices.id))
        .limit(query.limit + 1);
      const page = toPage(rows, query.limit, (row) => ({ at: row.createdAt, id: row.id }));

      return { items: await this.toDtosInTx(tx, page.items), nextCursor: page.nextCursor };
    });
  }

  async get(id: string): Promise<InvoiceDto> {
    return this.db.tenant(async (tx) => this.toDtoInTx(tx, await this.requireInTx(tx, id)));
  }

  async requireInTx(tx: Tx, id: string, forUpdate = false): Promise<InvoiceRow> {
    const row = await this.findInTx(tx, id, forUpdate);

    if (!row) {
      throw AppError.notFound('invoice');
    }

    return row;
  }

  async findInTx(tx: Tx, id: string, forUpdate = false): Promise<InvoiceRow | null> {
    const query = tx.select().from(invoices).where(eq(invoices.id, id));
    const [row] = forUpdate ? await query.for('update') : await query;

    return row ?? null;
  }

  async paymentsOf(tx: Tx, invoiceId: string): Promise<PaymentRow[]> {
    return tx
      .select()
      .from(payments)
      .where(eq(payments.invoiceId, invoiceId))
      .orderBy(asc(payments.receivedAt), asc(payments.id));
  }

  async clientOf(tx: Tx, row: InvoiceRow): Promise<ClientSummaryDto | null> {
    const project = await this.projects.requireInTx(tx, row.projectId).catch(() => null);

    if (!project?.propertyId) {
      return null;
    }

    return (
      (await this.customers.clientSummaries(tx, [project.propertyId])).get(project.propertyId) ??
      null
    );
  }

  async toDtoInTx(tx: Tx, row: InvoiceRow): Promise<InvoiceDto> {
    return (await this.toDtosInTx(tx, [row]))[0]!;
  }

  // ---- Internals ----

  private async toDtosInTx(tx: Tx, rows: InvoiceRow[]): Promise<InvoiceDto[]> {
    const ids = rows.map((row) => row.id);
    const paid =
      ids.length > 0
        ? await tx
            .select()
            .from(payments)
            .where(inArray(payments.invoiceId, ids))
            .orderBy(asc(payments.receivedAt), asc(payments.id))
        : [];
    const result: InvoiceDto[] = [];

    for (const row of rows) {
      result.push({
        id: row.id,
        projectId: row.projectId,
        client: await this.clientOf(tx, row),
        proposalId: row.proposalId,
        kind: row.kind,
        number: row.number,
        title: row.title,
        status: invoiceViewStatus(row),
        currency: row.currency,
        lines: row.lines,
        taxRatePercent: row.taxRatePercent,
        subtotalCents: row.subtotalCents,
        taxCents: row.taxCents,
        totalCents: row.totalCents,
        amountPaidCents: row.amountPaidCents,
        balanceCents: row.status === 'void' ? 0 : row.totalCents - row.amountPaidCents,
        notes: row.notes,
        dueOn: row.dueOn,
        allowOnlinePayment: row.allowOnlinePayment,
        issuedAt: row.issuedAt,
        paidAt: row.paidAt,
        voidedAt: row.voidedAt,
        voidReason: row.voidReason,
        documentId: row.documentId,
        payments: paid.filter((payment) => payment.invoiceId === row.id).map(toPaymentDto),
        version: row.version,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
      });
    }

    return result;
  }

  private async insertInTx(
    tx: Tx,
    input: {
      projectId: string;
      propertyId: string | null;
      proposalId: string | null;
      kind: InvoiceKind;
      title: string;
      taxRatePercent: number;
      lines: InvoiceRow['lines'];
      subtotalCents: number;
      taxCents: number;
      totalCents: number;
      notes: string | null;
      dueOn: string | null;
      allowOnlinePayment: boolean;
    },
  ): Promise<InvoiceRow> {
    const { companyId } = this.context.requireTenant();
    // Null in the worker, which drafts final invoices after a handover.
    const userId = this.context.actor?.userId ?? null;
    const settings = await this.settings.getInTx(tx);
    const client = input.propertyId
      ? (await this.customers.clientSummaries(tx, [input.propertyId])).get(input.propertyId)
      : undefined;
    const { propertyId: _propertyId, ...values } = input;
    const [created] = await tx
      .insert(invoices)
      .values({
        ...values,
        id: newId(),
        companyId,
        customerId: client?.customerId ?? null,
        currency: settings.currency,
        createdBy: userId,
        updatedBy: userId,
      })
      .returning();

    await this.audit.record(tx, {
      action: 'invoice.created',
      targetType: 'invoice',
      targetId: created!.id,
      projectId: input.projectId,
      after: audited(created!),
      metadata: { proposalId: input.proposalId },
    });

    return created!;
  }

  private async issueInTx(tx: Tx, invoice: InvoiceRow): Promise<InvoiceRow> {
    const actor = this.context.requireActor();

    this.requireDraft(invoice);

    if (invoice.totalCents <= 0) {
      throw new AppError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'invoice_total_zero',
        'An invoice must ask for more than nothing',
      );
    }

    const client = await this.clientOf(tx, invoice);
    const customerId = client?.customerId ?? invoice.customerId;
    const number = await this.nextNumber(tx, invoice.companyId);
    const { document } = await this.documents.createInTx(tx, {
      projectId: invoice.projectId,
      customerId,
      kind: 'invoice',
      title: `Invoice ${number}: ${invoice.title}`,
    });
    const now = new Date();
    const [issued] = await tx
      .update(invoices)
      .set({
        status: 'open',
        number,
        customerId,
        issuedAt: now,
        issuedBy: actor.userId,
        documentId: document.id,
        updatedAt: now,
        updatedBy: actor.userId,
        version: sql`${invoices.version} + 1`,
      })
      .where(eq(invoices.id, invoice.id))
      .returning();

    await this.audit.record(tx, {
      action: 'invoice.issued',
      targetType: 'invoice',
      targetId: invoice.id,
      projectId: invoice.projectId,
      metadata: { number, totalCents: invoice.totalCents, documentId: document.id },
    });
    await this.events.publish(tx, {
      type: 'invoice.issued',
      projectId: invoice.projectId,
      data: {
        invoiceId: invoice.id,
        number,
        kind: invoice.kind,
        totalCents: invoice.totalCents,
        currency: invoice.currency,
        customerId,
      },
    });

    return issued!;
  }

  /**
   * Adds up the payments that count (succeeded, less refunds) and moves the invoice between open
   * and paid to match. Publishes `invoice.paid` the moment it becomes paid.
   */
  private async refreshTotalsInTx(tx: Tx, invoiceId: string): Promise<InvoiceRow> {
    const invoice = await this.requireInTx(tx, invoiceId, true);
    const [sum] = await tx
      .select({
        paid: sql<number>`coalesce(sum(${payments.amountCents} - ${payments.refundedCents}), 0)::int`,
      })
      .from(payments)
      .where(
        and(eq(payments.invoiceId, invoiceId), inArray(payments.status, ['succeeded', 'refunded'])),
      );
    const amountPaidCents = sum?.paid ?? 0;
    const paidInFull = amountPaidCents >= invoice.totalCents;
    const status =
      invoice.status === 'open' && paidInFull
        ? 'paid'
        : invoice.status === 'paid' && !paidInFull
          ? 'open'
          : invoice.status;
    const [after] = await tx
      .update(invoices)
      .set({
        amountPaidCents,
        status,
        paidAt: status === 'paid' ? (invoice.paidAt ?? new Date()) : null,
        updatedAt: new Date(),
        version: sql`${invoices.version} + 1`,
      })
      .where(eq(invoices.id, invoiceId))
      .returning();

    if (status === 'paid' && invoice.status !== 'paid') {
      await this.audit.record(tx, {
        action: 'invoice.paid',
        targetType: 'invoice',
        targetId: invoiceId,
        projectId: invoice.projectId,
        metadata: { number: invoice.number, totalCents: invoice.totalCents },
      });
      await this.events.publish(tx, {
        type: 'invoice.paid',
        projectId: invoice.projectId,
        data: {
          invoiceId,
          number: invoice.number!,
          kind: invoice.kind,
          totalCents: invoice.totalCents,
          currency: invoice.currency,
          customerName: (await this.clientOf(tx, invoice))?.name ?? null,
          issuedBy: invoice.issuedBy,
        },
      });
    }

    return after!;
  }

  private async publishPayment(tx: Tx, invoice: InvoiceRow, payment: PaymentRow): Promise<void> {
    await this.events.publish(tx, {
      type: 'payment.received',
      projectId: invoice.projectId,
      data: {
        paymentId: payment.id,
        invoiceId: invoice.id,
        number: invoice.number!,
        amountCents: payment.amountCents,
        currency: payment.currency,
        method: payment.method,
        online: payment.stripeCheckoutSessionId !== null,
        customerName: (await this.clientOf(tx, invoice))?.name ?? null,
        issuedBy: invoice.issuedBy,
      },
    });
  }

  private requireDraft(invoice: InvoiceRow): void {
    if (invoice.status !== 'draft') {
      throw AppError.conflict(
        'invoice_not_draft',
        `This invoice is ${invoice.status} and can no longer be changed`,
      );
    }
  }

  private async nextNumber(tx: Tx, companyId: string): Promise<number> {
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtextextended(${`invoice_number:${companyId}`}, 0))`,
    );

    const [row] = await tx
      .select({ last: max(invoices.number) })
      .from(invoices)
      .where(eq(invoices.companyId, companyId));

    return row?.last ? row.last + 1 : FIRST_NUMBER;
  }
}

export function toPaymentDto(row: PaymentRow): PaymentDto {
  return {
    id: row.id,
    amountCents: row.amountCents,
    currency: row.currency,
    method: row.method,
    status: row.status,
    online: row.stripeCheckoutSessionId !== null,
    reference: row.reference,
    note: row.note,
    platformFeeCents: row.platformFeeCents,
    refundedCents: row.refundedCents,
    receivedAt: row.receivedAt,
    failureMessage: row.failureMessage,
  };
}

function idOf(value: string | { id: string } | null | undefined): string | null {
  return typeof value === 'string' ? value : (value?.id ?? null);
}

function audited(row: InvoiceRow): Record<string, unknown> {
  return {
    kind: row.kind,
    title: row.title,
    status: row.status,
    totalCents: row.totalCents,
    taxRatePercent: row.taxRatePercent,
    dueOn: row.dueOn,
    allowOnlinePayment: row.allowOnlinePayment,
    notes: row.notes,
  };
}
