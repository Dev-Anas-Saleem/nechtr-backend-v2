import { HttpStatus, Injectable } from '@nestjs/common';
import {
  and,
  asc,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  lt,
  max,
  ne,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';

import { AppError } from '../../common/errors/app-error.js';
import { decodeCursor, toPage } from '../../common/http/cursor.js';
import { newId } from '../../common/ids.js';
import { RequestContext } from '../../common/request-context.js';
import { DatabaseService, type Tx } from '../../database/database.service.js';
import { purchaseOrderLines, purchaseOrders } from '../../database/schema/index.js';
import { AuditService } from '../audit/audit.service.js';
import { BomsService } from '../bom/boms.service.js';
import { AccessoriesService } from '../catalog/accessories.service.js';
import { CatalogService } from '../catalog/catalog.service.js';
import { CompaniesService } from '../companies/companies.service.js';
import { CompanySettingsService } from '../companies/company-settings.service.js';
import { CustomersService } from '../customers/customers.service.js';
import { DocumentsService } from '../documents/documents.service.js';
import { DomainEventsService } from '../jobs/events/domain-events.service.js';
import { MessagesService } from '../notifications/messages.service.js';
import { InvoicesService } from '../payments/invoices.service.js';
import { ProjectsService } from '../projects/projects.service.js';
import { formatMoney } from '../proposals/money.js';
import { ProposalsService } from '../proposals/proposals.service.js';
import { netPriceCents } from '../suppliers/pricing.js';
import type { SupplierDto } from '../suppliers/suppliers.dto.js';
import { SuppliersService } from '../suppliers/suppliers.service.js';
import { planOrders, subtotalOf, type OrderableLine, type PlannedLine } from './order-split.js';
import type {
  CancelOrderDto,
  ConfirmOrderDto,
  CreateOrderDto,
  CreateOrderLineDto,
  OrderDto,
  OrderLineDto,
  OrderPageDto,
  OrderQueryDto,
  OrdersFromBomDto,
  OrdersFromBomResultDto,
  ReceiveOrderDto,
  SendOrderDto,
  UpdateOrderDto,
  UpdateOrderLineDto,
} from './orders.dto.js';
import { composeSupplierOrderMessage } from './supplier-order-message.js';

export type OrderRow = typeof purchaseOrders.$inferSelect;
export type OrderLineRow = typeof purchaseOrderLines.$inferSelect;

const FIRST_NUMBER = 1001;

/** Fields recorded in the audit log. */
const AUDITED = [
  'number',
  'status',
  'supplierId',
  'shipTo',
  'neededBy',
  'notes',
  'subtotalCents',
  'sentTo',
  'supplierReference',
  'expectedOn',
  'cancelReason',
] as const;

/**
 * Supplier orders (multi-brand ordering): drafts made from the signed option's BOM, split over
 * the suppliers the company buys from, then sent to each supplier by email, confirmed, and
 * received line by line. Sending waits for the client's deposit when the company asks for that.
 */
@Injectable()
export class PurchaseOrdersService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly context: RequestContext,
    private readonly events: DomainEventsService,
    private readonly projects: ProjectsService,
    private readonly proposals: ProposalsService,
    private readonly boms: BomsService,
    private readonly suppliers: SuppliersService,
    private readonly catalog: CatalogService,
    private readonly accessories: AccessoriesService,
    private readonly customers: CustomersService,
    private readonly companies: CompaniesService,
    private readonly settings: CompanySettingsService,
    private readonly documents: DocumentsService,
    private readonly messages: MessagesService,
    private readonly invoices: InvoicesService,
  ) {}

  // ---- Making drafts ----

  /**
   * Drafts one order per supplier from a BOM: the one given, or the BOM of the option the client
   * signed. Refused while the BOM has orders that are not cancelled, so nothing is ordered twice.
   */
  async createFromBom(projectId: string, input: OrdersFromBomDto): Promise<OrdersFromBomResultDto> {
    return this.db.tenant(async (tx) => {
      const project = await this.projects.requireInTx(tx, projectId, true);
      const signed = await this.proposals.signedForProjectInTx(tx, projectId);
      const bomId = input.bomId ?? signed?.option.bomId ?? null;

      if (!bomId) {
        throw new AppError(
          HttpStatus.UNPROCESSABLE_ENTITY,
          'bom_required',
          signed
            ? 'The signed option has no BOM. Choose a BOM of the project.'
            : 'No proposal is signed yet. Choose a BOM of the project.',
        );
      }

      const existing = await tx
        .select({ id: purchaseOrders.id, number: purchaseOrders.number })
        .from(purchaseOrders)
        .where(
          and(
            eq(purchaseOrders.projectId, projectId),
            eq(purchaseOrders.bomId, bomId),
            ne(purchaseOrders.status, 'cancelled'),
          ),
        );

      if (existing.length > 0) {
        throw AppError.conflict(
          'bom_already_ordered',
          'This BOM already has orders. Cancel or delete them first, or add lines by hand.',
          { orderNumbers: existing.map((row) => row.number) },
        );
      }

      const { bom, quotes } = await this.boms.forOrderInTx(tx, projectId, bomId, input.supplierId);

      if (quotes.length === 0) {
        throw AppError.conflict(
          'no_suppliers',
          'Link the suppliers you buy from first (or name one), so the BOM can be priced.',
        );
      }

      const lines: OrderableLine[] = bom.lines.map((line) => {
        const item = line.fixture ?? line.accessory;

        return {
          bomLineId: line.id,
          itemType: line.itemType as OrderableLine['itemType'],
          fixtureId: line.fixture?.id ?? null,
          accessoryId: line.accessory?.id ?? null,
          description: item
            ? `${item.brandName} ${item.model} ${item.name}`
            : (line.description ?? 'Item'),
          quantity: line.quantity,
          unit: line.unit,
        };
      });
      const plan = planOrders(
        lines,
        quotes.map((quote) => ({
          supplierId: quote.supplier.id,
          prices: new Map(
            quote.lines.flatMap((priced) =>
              priced.sku !== null && priced.netUnitPriceCents !== null
                ? [
                    [
                      priced.lineId,
                      { sku: priced.sku, netUnitPriceCents: priced.netUnitPriceCents },
                    ],
                  ]
                : [],
            ),
          ),
        })),
        input.supplierId,
      );
      const address = await this.addressOf(tx, project.propertyId);
      const created: OrderRow[] = [];

      for (const [supplierId, planned] of plan.orders) {
        created.push(
          await this.insertInTx(tx, {
            projectId,
            supplierId,
            proposalId: signed && signed.option.bomId === bomId ? signed.proposal.id : null,
            bomId,
            shipTo: address,
            neededBy: null,
            notes: null,
            lines: planned,
          }),
        );
      }

      return {
        orders: await this.toDtosInTx(tx, created),
        skipped: plan.skipped.map((line) => ({
          bomLineId: line.bomLineId,
          description: line.description,
          quantity: line.quantity,
        })),
      };
    });
  }

  /** An order written by hand: to any active supplier, with catalog or custom lines. */
  async create(projectId: string, input: CreateOrderDto): Promise<OrderDto> {
    return this.db.tenant(async (tx) => {
      const project = await this.projects.requireInTx(tx, projectId);
      const [pricing] = await this.suppliers.pricingInTx(tx, input.supplierId);
      const lines: PlannedLine[] = [];

      for (const line of input.lines ?? []) {
        lines.push(await this.lineFromInput(tx, line, pricing));
      }

      const created = await this.insertInTx(tx, {
        projectId,
        supplierId: input.supplierId,
        proposalId: null,
        bomId: null,
        shipTo:
          input.shipTo === undefined ? await this.addressOf(tx, project.propertyId) : input.shipTo,
        neededBy: input.neededBy ?? null,
        notes: input.notes ?? null,
        lines,
        lineIds: (input.lines ?? []).map((line) => line.id),
      });

      return this.toDtoInTx(tx, created);
    });
  }

  async update(id: string, input: UpdateOrderDto): Promise<OrderDto> {
    return this.db.tenant(async (tx) => {
      const before = await this.requireInTx(tx, id, true);

      await this.checkVersion(tx, before, input.version);
      this.requireDraft(before);

      const [after] = await tx
        .update(purchaseOrders)
        .set({
          shipTo: input.shipTo === undefined ? before.shipTo : input.shipTo,
          neededBy: input.neededBy === undefined ? before.neededBy : input.neededBy,
          notes: input.notes === undefined ? before.notes : input.notes,
          ...this.touched(),
        })
        .where(eq(purchaseOrders.id, id))
        .returning();

      await this.record(tx, 'purchase_order.updated', before, after!);

      return this.toDtoInTx(tx, after!);
    });
  }

  async remove(id: string): Promise<void> {
    await this.db.tenant(async (tx) => {
      const order = await this.requireInTx(tx, id, true);

      if (order.status !== 'draft') {
        throw AppError.conflict(
          'order_not_draft',
          'Only a draft can be deleted. Cancel a sent order instead.',
        );
      }

      await tx.delete(purchaseOrders).where(eq(purchaseOrders.id, id));
      await this.audit.record(tx, {
        action: 'purchase_order.deleted',
        targetType: 'purchase_order',
        targetId: id,
        projectId: order.projectId,
        before: audited(order),
      });
    });
  }

  // ---- Lines of a draft ----

  async addLine(id: string, input: CreateOrderLineDto): Promise<OrderDto> {
    return this.db.tenant(async (tx) => {
      const order = await this.requireInTx(tx, id, true);

      this.requireDraft(order);

      if (input.id) {
        const [existing] = await tx
          .select({ orderId: purchaseOrderLines.orderId })
          .from(purchaseOrderLines)
          .where(eq(purchaseOrderLines.id, input.id));

        if (existing?.orderId === id) {
          return this.toDtoInTx(tx, order);
        }

        if (existing) {
          throw AppError.conflict('id_conflict', 'This id is already used. Generate a new one.');
        }
      }

      const [pricing] = await this.suppliers.pricingInTx(tx, order.supplierId).catch(() => []);
      const line = await this.lineFromInput(tx, input, pricing);
      const [last] = await tx
        .select({ position: max(purchaseOrderLines.position) })
        .from(purchaseOrderLines)
        .where(eq(purchaseOrderLines.orderId, id));

      await this.insertLines(tx, order, [line], (last?.position ?? -1) + 1, [input.id]);
      await this.audit.record(tx, {
        action: 'purchase_order.line_added',
        targetType: 'purchase_order',
        targetId: id,
        projectId: order.projectId,
        after: pickLine(line),
      });

      return this.toDtoInTx(tx, await this.recomputeInTx(tx, order));
    });
  }

  async updateLine(id: string, lineId: string, input: UpdateOrderLineDto): Promise<OrderDto> {
    return this.db.tenant(async (tx) => {
      const order = await this.requireInTx(tx, id, true);

      this.requireDraft(order);

      const before = await this.requireLine(tx, id, lineId);
      const quantity = input.quantity ?? before.quantity;
      const unitPriceCents =
        input.unitPriceCents === undefined ? before.unitPriceCents : input.unitPriceCents;
      const [after] = await tx
        .update(purchaseOrderLines)
        .set({
          quantity,
          unitPriceCents,
          totalCents: unitPriceCents === null ? null : unitPriceCents * quantity,
          description: input.description ?? before.description,
          sku: input.sku === undefined ? before.sku : input.sku,
          updatedAt: new Date(),
          updatedBy: this.context.requireActor().userId,
          version: sql`${purchaseOrderLines.version} + 1`,
        })
        .where(eq(purchaseOrderLines.id, lineId))
        .returning();

      await this.audit.record(tx, {
        action: 'purchase_order.line_updated',
        targetType: 'purchase_order',
        targetId: id,
        projectId: order.projectId,
        before: pickLine(before),
        after: pickLine(after!),
        metadata: { lineId },
      });

      return this.toDtoInTx(tx, await this.recomputeInTx(tx, order));
    });
  }

  async removeLine(id: string, lineId: string): Promise<OrderDto> {
    return this.db.tenant(async (tx) => {
      const order = await this.requireInTx(tx, id, true);

      this.requireDraft(order);

      const before = await this.requireLine(tx, id, lineId);

      await tx.delete(purchaseOrderLines).where(eq(purchaseOrderLines.id, lineId));
      await this.audit.record(tx, {
        action: 'purchase_order.line_removed',
        targetType: 'purchase_order',
        targetId: id,
        projectId: order.projectId,
        before: pickLine(before),
        metadata: { lineId },
      });

      return this.toDtoInTx(tx, await this.recomputeInTx(tx, order));
    });
  }

  // ---- Sending, confirming, receiving, cancelling ----

  /**
   * Places a draft with the supplier: emails it (or just marks it sent when ordered some other
   * way), makes the printable PDF and moves the project to ordered. With the company's
   * `ordersRequireDeposit` on, waits until the client has paid the deposit. A shop stock order
   * has no client, so it neither waits nor moves a project.
   */
  async send(id: string, input: SendOrderDto): Promise<OrderDto> {
    const actor = this.context.requireActor();

    return this.db.tenant(async (tx) => {
      const before = await this.requireInTx(tx, id, true);

      await this.checkVersion(tx, before, input.version);
      this.requireDraft(before);

      const lines = await this.linesOf(tx, id);

      if (lines.length === 0) {
        throw AppError.conflict('order_empty', 'Add at least one line before sending');
      }

      const settings = await this.settings.getInTx(tx);

      if (settings.ordersRequireDeposit && before.projectId) {
        const deposit = await this.invoices.depositStatusInTx(tx, before.projectId);

        if (!deposit.paid) {
          throw AppError.conflict(
            'deposit_not_paid',
            `The client has paid ${formatMoney(deposit.paidCents, before.currency)} of the ${formatMoney(deposit.depositCents, before.currency)} deposit. Orders go out once it is paid (a company setting).`,
            { depositCents: deposit.depositCents, paidCents: deposit.paidCents },
          );
        }
      }

      const supplier = (await this.suppliers.findInTx(tx, [before.supplierId])).get(
        before.supplierId,
      )!;
      const method = input.method ?? 'email';
      const to = method === 'email' ? (input.to ?? supplier.orderEmail) : null;

      if (method === 'email' && !to) {
        throw new AppError(
          HttpStatus.UNPROCESSABLE_ENTITY,
          'supplier_email_missing',
          `${supplier.name} has no order email. Give one, or send with method none if you ordered another way.`,
        );
      }

      if (before.projectId) {
        await this.projects.requireInTx(tx, before.projectId);
      }

      const { document } = await this.documents.createInTx(tx, {
        projectId: before.projectId,
        customerId: null,
        kind: 'purchase_order',
        title: `Purchase order ${before.number}: ${supplier.name}`,
      });
      const now = new Date();
      const [after] = await tx
        .update(purchaseOrders)
        .set({
          status: 'sent',
          sentAt: now,
          sentBy: actor.userId,
          sentTo: to,
          documentId: document.id,
          ...this.touched(),
        })
        .where(eq(purchaseOrders.id, id))
        .returning();

      if (to) {
        await this.emailSupplier(tx, after!, supplier, lines, {
          kind: 'order',
          to,
          note: input.note ?? null,
          timezone: settings.timezone,
          companyPhone: settings.contactPhone,
          replyTo: settings.contactEmail,
        });
      }

      await this.record(tx, 'purchase_order.sent', before, after!, {
        method,
        documentId: document.id,
      });
      await this.events.publish(tx, {
        type: 'order.placed',
        projectId: before.projectId,
        data: {
          orderId: id,
          number: after!.number,
          supplierId: supplier.id,
          supplierName: supplier.name,
          subtotalCents: after!.subtotalCents,
          currency: after!.currency,
        },
      });

      if (before.projectId) {
        await this.projects.advanceStageInTx(tx, before.projectId, 'ordered');
      }

      return this.toDtoInTx(tx, after!);
    });
  }

  /** The supplier confirmed: their order number and when it should arrive. */
  async confirm(id: string, input: ConfirmOrderDto): Promise<OrderDto> {
    return this.db.tenant(async (tx) => {
      const before = await this.requireInTx(tx, id, true);

      await this.checkVersion(tx, before, input.version);

      if (before.status !== 'sent' && before.status !== 'confirmed') {
        throw AppError.conflict('order_not_sent', 'Only a sent order can be confirmed');
      }

      const [after] = await tx
        .update(purchaseOrders)
        .set({
          status: 'confirmed',
          confirmedAt: before.confirmedAt ?? new Date(),
          supplierReference: input.supplierReference ?? before.supplierReference,
          expectedOn: input.expectedOn ?? before.expectedOn,
          ...this.touched(),
        })
        .where(eq(purchaseOrders.id, id))
        .returning();

      await this.record(tx, 'purchase_order.confirmed', before, after!);

      return this.toDtoInTx(tx, after!);
    });
  }

  /**
   * Records what arrived, line by line (totals, not increments, so a retry changes nothing), or
   * everything at once. When every line is in, the order is delivered.
   */
  async receive(id: string, input: ReceiveOrderDto): Promise<OrderDto> {
    if (!input.all && !input.lines?.length) {
      throw new AppError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'receipt_empty',
        'Say what arrived: lines, or all',
      );
    }

    return this.db.tenant(async (tx) => {
      const before = await this.requireInTx(tx, id, true);

      if (before.status !== 'sent' && before.status !== 'confirmed') {
        throw AppError.conflict(
          before.status === 'delivered' ? 'order_delivered' : 'order_not_sent',
          before.status === 'delivered'
            ? 'Everything on this order has already arrived'
            : 'Only a sent order can be received',
        );
      }

      const lines = await this.linesOf(tx, id);
      const byId = new Map(lines.map((line) => [line.id, line]));
      const received = input.all
        ? lines.map((line) => ({ lineId: line.id, receivedQuantity: line.quantity }))
        : input.lines!;

      for (const entry of received) {
        const line = byId.get(entry.lineId);

        if (!line) {
          throw AppError.notFound('line');
        }

        if (entry.receivedQuantity > line.quantity) {
          throw new AppError(
            HttpStatus.UNPROCESSABLE_ENTITY,
            'received_too_many',
            `Only ${line.quantity} of "${line.description}" were ordered`,
            { lineId: line.id },
          );
        }

        if (entry.receivedQuantity !== line.receivedQuantity) {
          await tx
            .update(purchaseOrderLines)
            .set({
              receivedQuantity: entry.receivedQuantity,
              updatedAt: new Date(),
              updatedBy: this.context.requireActor().userId,
              version: sql`${purchaseOrderLines.version} + 1`,
            })
            .where(eq(purchaseOrderLines.id, line.id));
          line.receivedQuantity = entry.receivedQuantity;
        }
      }

      const complete = lines.every((line) => line.receivedQuantity >= line.quantity);
      const [after] = await tx
        .update(purchaseOrders)
        .set({
          ...(complete ? { status: 'delivered' as const, deliveredAt: new Date() } : {}),
          ...this.touched(),
        })
        .where(eq(purchaseOrders.id, id))
        .returning();

      await this.record(tx, 'purchase_order.received', before, after!, {
        lines: received,
        complete,
      });

      if (complete) {
        const supplier = (await this.suppliers.findInTx(tx, [after!.supplierId])).get(
          after!.supplierId,
        )!;

        await this.events.publish(tx, {
          type: 'order.delivered',
          projectId: after!.projectId,
          data: {
            orderId: id,
            number: after!.number,
            supplierName: supplier.name,
            sentBy: after!.sentBy,
          },
        });
      }

      return this.toDtoInTx(tx, after!);
    });
  }

  /** Calls an order off. A sent order that was emailed gets a cancellation email too. */
  async cancel(id: string, input: CancelOrderDto): Promise<OrderDto> {
    return this.db.tenant(async (tx) => {
      const before = await this.requireInTx(tx, id, true);

      await this.checkVersion(tx, before, input.version);

      if (before.status === 'cancelled') {
        return this.toDtoInTx(tx, before);
      }

      if (before.status === 'delivered') {
        throw AppError.conflict('order_delivered', 'A delivered order cannot be cancelled');
      }

      const [after] = await tx
        .update(purchaseOrders)
        .set({
          status: 'cancelled',
          cancelledAt: new Date(),
          cancelReason: input.reason ?? null,
          ...this.touched(),
        })
        .where(eq(purchaseOrders.id, id))
        .returning();

      if (before.sentTo) {
        const settings = await this.settings.getInTx(tx);
        const supplier = (await this.suppliers.findInTx(tx, [before.supplierId])).get(
          before.supplierId,
        )!;

        await this.emailSupplier(tx, after!, supplier, [], {
          kind: 'cancel',
          to: before.sentTo,
          note: null,
          reason: input.reason ?? null,
          timezone: settings.timezone,
          companyPhone: settings.contactPhone,
          replyTo: settings.contactEmail,
        });
      }

      await this.record(tx, 'purchase_order.cancelled', before, after!);

      return this.toDtoInTx(tx, after!);
    });
  }

  // ---- Reading ----

  async get(id: string): Promise<OrderDto> {
    return this.db.tenant(async (tx) => this.toDtoInTx(tx, await this.requireInTx(tx, id)));
  }

  async listForProject(projectId: string): Promise<OrderDto[]> {
    return this.db.tenant(async (tx) => {
      await this.projects.requireInTx(tx, projectId);

      const rows = await tx
        .select()
        .from(purchaseOrders)
        .where(eq(purchaseOrders.projectId, projectId))
        .orderBy(asc(purchaseOrders.createdAt), asc(purchaseOrders.id));

      return this.toDtosInTx(tx, rows);
    });
  }

  /** Every order of the company, newest first: what is still to arrive, by status. */
  async list(query: OrderQueryDto): Promise<OrderPageDto> {
    const { companyId } = this.context.requireTenant();
    const filters: SQL[] = [eq(purchaseOrders.companyId, companyId)];

    if (query.status) {
      filters.push(eq(purchaseOrders.status, query.status));
    }

    if (query.projectId) {
      filters.push(eq(purchaseOrders.projectId, query.projectId));
    }

    if (query.supplierId) {
      filters.push(eq(purchaseOrders.supplierId, query.supplierId));
    }

    if (query.stock !== undefined) {
      filters.push(
        query.stock ? isNull(purchaseOrders.projectId) : isNotNull(purchaseOrders.projectId),
      );
    }

    if (query.cursor) {
      const { at, id } = decodeCursor(query.cursor);

      filters.push(
        or(
          lt(purchaseOrders.createdAt, at),
          and(eq(purchaseOrders.createdAt, at), lt(purchaseOrders.id, id)),
        )!,
      );
    }

    return this.db.tenant(async (tx) => {
      const rows = await tx
        .select()
        .from(purchaseOrders)
        .where(and(...filters))
        .orderBy(desc(purchaseOrders.createdAt), desc(purchaseOrders.id))
        .limit(query.limit + 1);
      const page = toPage(rows, query.limit, (row) => ({ at: row.createdAt, id: row.id }));

      return { items: await this.toDtosInTx(tx, page.items), nextCursor: page.nextCursor };
    });
  }

  // ---- For other modules ----

  /**
   * For the marketplace: drafts one order per supplier from a checked out cart, for a project or
   * (without one) for shop stock.
   */
  async createFromCheckoutInTx(
    tx: Tx,
    input: {
      checkoutId: string;
      projectId: string | null;
      /** Undefined: the job site, or the company's address for shop stock. */
      shipTo?: string | null;
      neededBy: string | null;
      notes: string | null;
      orders: Array<{ supplierId: string; lines: PlannedLine[] }>;
    },
  ): Promise<OrderDto[]> {
    const project = input.projectId
      ? await this.projects.requireInTx(tx, input.projectId, true)
      : null;
    const shipTo =
      input.shipTo !== undefined
        ? input.shipTo
        : project
          ? await this.addressOf(tx, project.propertyId)
          : (await this.settings.getInTx(tx)).address;
    const created: OrderRow[] = [];

    for (const { supplierId, lines } of input.orders) {
      created.push(
        await this.insertInTx(tx, {
          projectId: input.projectId,
          supplierId,
          proposalId: null,
          bomId: null,
          checkoutId: input.checkoutId,
          shipTo,
          neededBy: input.neededBy,
          notes: input.notes,
          lines,
        }),
      );
    }

    return this.toDtosInTx(tx, created);
  }

  /** For the marketplace: the orders a checkout already made, so a retry returns them. */
  async listByCheckoutInTx(tx: Tx, checkoutId: string): Promise<OrderDto[]> {
    const rows = await tx
      .select()
      .from(purchaseOrders)
      .where(eq(purchaseOrders.checkoutId, checkoutId))
      .orderBy(asc(purchaseOrders.number));

    return this.toDtosInTx(tx, rows);
  }

  /** For install jobs and the purchase order PDF: an order with its lines and supplier. */
  async requireInTx(tx: Tx, id: string, forUpdate = false): Promise<OrderRow> {
    const query = tx.select().from(purchaseOrders).where(eq(purchaseOrders.id, id));
    const [row] = forUpdate ? await query.for('update') : await query;

    if (!row) {
      throw AppError.notFound('purchase_order');
    }

    return row;
  }

  async linesOf(tx: Tx, orderId: string): Promise<OrderLineRow[]> {
    return tx
      .select()
      .from(purchaseOrderLines)
      .where(eq(purchaseOrderLines.orderId, orderId))
      .orderBy(asc(purchaseOrderLines.position), asc(purchaseOrderLines.createdAt));
  }

  /** For install jobs: how the project's orders stand (not cancelled ones). */
  async summaryForProjectInTx(
    tx: Tx,
    projectId: string,
  ): Promise<Array<{ id: string; number: number; status: string; supplierName: string }>> {
    const rows = await tx
      .select()
      .from(purchaseOrders)
      .where(and(eq(purchaseOrders.projectId, projectId), ne(purchaseOrders.status, 'cancelled')))
      .orderBy(asc(purchaseOrders.number));
    const suppliers = await this.suppliers.findInTx(
      tx,
      rows.map((row) => row.supplierId),
    );

    return rows.map((row) => ({
      id: row.id,
      number: row.number,
      status: row.status,
      supplierName: suppliers.get(row.supplierId)?.name ?? 'Supplier',
    }));
  }

  // ---- Internals ----

  private async insertInTx(
    tx: Tx,
    input: {
      projectId: string | null;
      supplierId: string;
      proposalId: string | null;
      bomId: string | null;
      checkoutId?: string;
      shipTo: string | null;
      neededBy: string | null;
      notes: string | null;
      lines: PlannedLine[];
      lineIds?: Array<string | undefined>;
    },
  ): Promise<OrderRow> {
    const { companyId } = this.context.requireTenant();
    const actor = this.context.requireActor();
    const supplier = (await this.suppliers.findInTx(tx, [input.supplierId])).get(input.supplierId);

    if (!supplier?.active) {
      throw AppError.notFound('supplier');
    }

    const link = await this.suppliers.linkInTx(tx, input.supplierId);
    const number = await this.nextNumber(tx, companyId);
    const [created] = await tx
      .insert(purchaseOrders)
      .values({
        id: newId(),
        companyId,
        projectId: input.projectId,
        supplierId: input.supplierId,
        proposalId: input.proposalId,
        bomId: input.bomId,
        checkoutId: input.checkoutId ?? null,
        number,
        currency: supplier.currency,
        discountPct: link?.discountPct ?? 0,
        accountNumber: link?.accountNumber ?? null,
        shipTo: input.shipTo,
        neededBy: input.neededBy,
        notes: input.notes,
        subtotalCents: subtotalOf(input.lines),
        createdBy: actor.userId,
        updatedBy: actor.userId,
      })
      .returning();

    await this.insertLines(tx, created!, input.lines, 0, input.lineIds);
    await this.audit.record(tx, {
      action: 'purchase_order.created',
      targetType: 'purchase_order',
      targetId: created!.id,
      projectId: input.projectId,
      after: audited(created!),
      metadata: {
        bomId: input.bomId,
        lines: input.lines.length,
        ...(input.checkoutId ? { checkoutId: input.checkoutId } : {}),
      },
    });

    return created!;
  }

  private async insertLines(
    tx: Tx,
    order: OrderRow,
    lines: PlannedLine[],
    firstPosition: number,
    ids: Array<string | undefined> = [],
  ): Promise<void> {
    if (lines.length === 0) {
      return;
    }

    const userId = this.context.requireActor().userId;

    await tx.insert(purchaseOrderLines).values(
      lines.map((line, index) => ({
        id: ids[index] ?? newId(),
        companyId: order.companyId,
        orderId: order.id,
        position: firstPosition + index,
        itemType: line.itemType,
        fixtureId: line.fixtureId,
        accessoryId: line.accessoryId,
        description: line.description,
        sku: line.sku,
        quantity: line.quantity,
        unit: line.unit,
        unitPriceCents: line.unitPriceCents,
        totalCents: line.totalCents,
        bomLineId: line.bomLineId || null,
        createdBy: userId,
        updatedBy: userId,
      })),
    );
  }

  /** A line typed in by hand, priced from the supplier's list unless a price is given. */
  private async lineFromInput(
    tx: Tx,
    input: CreateOrderLineDto,
    pricing: Awaited<ReturnType<SuppliersService['pricingInTx']>>[number] | undefined,
  ): Promise<PlannedLine> {
    if (input.fixtureId && input.accessoryId) {
      throw new AppError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'order_line_invalid',
        'A line is a fixture, an accessory, or neither (custom), not both',
      );
    }

    let description = input.description;
    let unit = 'each';
    let key: string | null = null;

    if (input.fixtureId) {
      const fixture = (await this.catalog.requireActiveFixtures(tx, [input.fixtureId])).get(
        input.fixtureId,
      )!;

      description ??= `${fixture.brandName} ${fixture.model} ${fixture.name}`;
      key = `f:${fixture.id}`;
    } else if (input.accessoryId) {
      const accessory = (await this.accessories.requireActiveInTx(tx, [input.accessoryId])).get(
        input.accessoryId,
      )!;

      description ??= `${accessory.brandName} ${accessory.model} ${accessory.name}`;
      unit = accessory.unit;
      key = `a:${accessory.id}`;
    } else if (!description) {
      throw new AppError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'order_line_invalid',
        'Say what a custom line is (description)',
      );
    }

    const listed = key ? pricing?.priceList.get(key) : undefined;
    const listedNet = listed
      ? netPriceCents(listed.unitPriceCents, pricing?.discountPct ?? 0)
      : null;
    const unitPriceCents = input.unitPriceCents === undefined ? listedNet : input.unitPriceCents;

    return {
      bomLineId: '',
      itemType: input.fixtureId ? 'fixture' : input.accessoryId ? 'accessory' : 'custom',
      fixtureId: input.fixtureId ?? null,
      accessoryId: input.accessoryId ?? null,
      description: description!,
      quantity: input.quantity,
      unit,
      sku: input.sku ?? listed?.sku ?? null,
      unitPriceCents,
      totalCents: unitPriceCents === null ? null : unitPriceCents * input.quantity,
    };
  }

  /** Recomputes the subtotal after a line changed, and bumps the version. */
  private async recomputeInTx(tx: Tx, order: OrderRow): Promise<OrderRow> {
    const lines = await this.linesOf(tx, order.id);
    const [after] = await tx
      .update(purchaseOrders)
      .set({ subtotalCents: subtotalOf(lines), ...this.touched() })
      .where(eq(purchaseOrders.id, order.id))
      .returning();

    return after!;
  }

  private async emailSupplier(
    tx: Tx,
    order: OrderRow,
    supplier: SupplierDto,
    lines: OrderLineRow[],
    options: {
      kind: 'order' | 'cancel';
      to: string;
      note: string | null;
      reason?: string | null;
      timezone: string;
      companyPhone: string | null;
      replyTo: string | null;
    },
  ): Promise<void> {
    const company = await this.companies.getCurrent();
    const words = composeSupplierOrderMessage({
      kind: options.kind,
      companyName: company.name,
      companyPhone: options.companyPhone,
      supplierName: supplier.name,
      number: order.number,
      accountNumber: order.accountNumber,
      shipTo: order.shipTo,
      neededBy: order.neededBy
        ? new Intl.DateTimeFormat('en-US', { dateStyle: 'long', timeZone: 'UTC' }).format(
            new Date(`${order.neededBy}T12:00:00Z`),
          )
        : null,
      notes: order.notes,
      note: options.note,
      reason: options.reason,
      currency: order.currency,
      lines: lines.map((line) => ({
        sku: line.sku,
        description: line.description,
        quantity: line.quantity,
        unit: line.unit,
        unitPriceCents: line.unitPriceCents,
      })),
    });

    await this.messages.queueInTx(tx, {
      channel: 'email',
      recipient: options.to,
      subject: words.subject,
      body: words.text,
      html: words.html,
      projectId: order.projectId,
      fromName: company.name,
      replyTo: options.replyTo,
    });
  }

  private async addressOf(tx: Tx, propertyId: string | null): Promise<string | null> {
    if (!propertyId) {
      return null;
    }

    const client = (await this.customers.clientSummaries(tx, [propertyId])).get(propertyId);

    return client?.formattedAddress ?? null;
  }

  private async requireLine(tx: Tx, orderId: string, lineId: string): Promise<OrderLineRow> {
    const [row] = await tx
      .select()
      .from(purchaseOrderLines)
      .where(and(eq(purchaseOrderLines.id, lineId), eq(purchaseOrderLines.orderId, orderId)))
      .for('update');

    if (!row) {
      throw AppError.notFound('line');
    }

    return row;
  }

  private requireDraft(order: OrderRow): void {
    if (order.status !== 'draft') {
      throw AppError.conflict(
        'order_not_draft',
        'This order has been sent. Cancel it and make another to change it.',
      );
    }
  }

  private async checkVersion(tx: Tx, order: OrderRow, version: number): Promise<void> {
    if (order.version !== version) {
      throw AppError.versionConflict('purchase order', await this.toDtoInTx(tx, order));
    }
  }

  private touched() {
    return {
      updatedAt: new Date(),
      updatedBy: this.context.requireActor().userId,
      version: sql`${purchaseOrders.version} + 1`,
    };
  }

  private async record(
    tx: Tx,
    action: string,
    before: OrderRow,
    after: OrderRow,
    metadata?: Record<string, unknown>,
  ): Promise<void> {
    await this.audit.record(tx, {
      action,
      targetType: 'purchase_order',
      targetId: after.id,
      projectId: after.projectId,
      before: audited(before),
      after: audited(after),
      metadata,
    });
  }

  private async nextNumber(tx: Tx, companyId: string): Promise<number> {
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtextextended(${`purchase_order_number:${companyId}`}, 0))`,
    );

    const [row] = await tx
      .select({ last: max(purchaseOrders.number) })
      .from(purchaseOrders)
      .where(eq(purchaseOrders.companyId, companyId));

    return row?.last ? row.last + 1 : FIRST_NUMBER;
  }

  async toDtoInTx(tx: Tx, row: OrderRow): Promise<OrderDto> {
    return (await this.toDtosInTx(tx, [row]))[0]!;
  }

  private async toDtosInTx(tx: Tx, rows: OrderRow[]): Promise<OrderDto[]> {
    if (rows.length === 0) {
      return [];
    }

    const suppliers = await this.suppliers.findInTx(
      tx,
      rows.map((row) => row.supplierId),
    );
    const lines = await tx
      .select()
      .from(purchaseOrderLines)
      .where(
        inArray(
          purchaseOrderLines.orderId,
          rows.map((row) => row.id),
        ),
      )
      .orderBy(asc(purchaseOrderLines.position), asc(purchaseOrderLines.createdAt));
    const byOrder = new Map<string, OrderLineRow[]>();

    for (const line of lines) {
      byOrder.set(line.orderId, [...(byOrder.get(line.orderId) ?? []), line]);
    }

    return rows.map((row) => {
      const own = byOrder.get(row.id) ?? [];

      return {
        id: row.id,
        projectId: row.projectId,
        number: row.number,
        status: row.status,
        partlyReceived:
          own.some((line) => line.receivedQuantity > 0) &&
          own.some((line) => line.receivedQuantity < line.quantity),
        supplier: suppliers.get(row.supplierId)!,
        proposalId: row.proposalId,
        bomId: row.bomId,
        checkoutId: row.checkoutId,
        currency: row.currency,
        discountPct: row.discountPct,
        accountNumber: row.accountNumber,
        shipTo: row.shipTo,
        neededBy: row.neededBy,
        notes: row.notes,
        subtotalCents: row.subtotalCents,
        unpricedLines: own.filter((line) => line.unitPriceCents === null).length,
        lines: own.map(toLineDto),
        sentAt: row.sentAt,
        sentTo: row.sentTo,
        confirmedAt: row.confirmedAt,
        supplierReference: row.supplierReference,
        expectedOn: row.expectedOn,
        deliveredAt: row.deliveredAt,
        cancelledAt: row.cancelledAt,
        cancelReason: row.cancelReason,
        documentId: row.documentId,
        createdAt: row.createdAt,
        version: row.version,
      };
    });
  }
}

function toLineDto(row: OrderLineRow): OrderLineDto {
  return {
    id: row.id,
    itemType: row.itemType,
    fixtureId: row.fixtureId,
    accessoryId: row.accessoryId,
    description: row.description,
    sku: row.sku,
    quantity: row.quantity,
    unit: row.unit,
    unitPriceCents: row.unitPriceCents,
    totalCents: row.totalCents,
    receivedQuantity: row.receivedQuantity,
    bomLineId: row.bomLineId,
    version: row.version,
  };
}

function audited(row: OrderRow): Record<string, unknown> {
  return Object.fromEntries(AUDITED.map((key) => [key, row[key]]));
}

function pickLine(line: {
  description: string;
  quantity: number;
  sku: string | null;
  unitPriceCents: number | null;
}): Record<string, unknown> {
  return {
    description: line.description,
    quantity: line.quantity,
    sku: line.sku,
    unitPriceCents: line.unitPriceCents,
  };
}
