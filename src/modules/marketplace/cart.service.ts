import { HttpStatus, Injectable } from '@nestjs/common';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';

import { AppError } from '../../common/errors/app-error.js';
import { newId } from '../../common/ids.js';
import { RequestContext } from '../../common/request-context.js';
import { DatabaseService, type Tx } from '../../database/database.service.js';
import { marketplaceCartLines, marketplaceCarts } from '../../database/schema/index.js';
import { AuditService } from '../audit/audit.service.js';
import type { PlannedLine } from '../orders/order-split.js';
import { PurchaseOrdersService } from '../orders/purchase-orders.service.js';
import { SuppliersService, type SupplierOffer } from '../suppliers/suppliers.service.js';
import { MarketplaceItemsService, type CatalogItem } from './marketplace-items.service.js';
import type {
  CartDto,
  CartLineDto,
  CartSupplierDto,
  CheckoutDto,
  CheckoutResultDto,
  SetCartItemDto,
} from './marketplace.dto.js';
import { sellableQuantity } from './order-quantity.js';

type CartRow = typeof marketplaceCarts.$inferSelect;
type CartLineRow = typeof marketplaceCartLines.$inferSelect;

/** A cart line with what it points at today. */
interface CartEntry {
  row: CartLineRow;
  offer: SupplierOffer;
  item: CatalogItem;
}

const MAX_LINES = 500;

/**
 * The caller's marketplace cart: offers from any number of suppliers, at today's prices. Checkout
 * turns it into one draft purchase order per supplier, which then goes through the usual review
 * and send (deposit rule, PDF, email) in the orders module.
 */
@Injectable()
export class CartService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly context: RequestContext,
    private readonly items: MarketplaceItemsService,
    private readonly suppliers: SuppliersService,
    private readonly orders: PurchaseOrdersService,
  ) {}

  async get(): Promise<CartDto> {
    return this.db.tenant(async (tx) => this.toDtoInTx(tx, await this.findCart(tx)));
  }

  /** Puts an offer in the cart, or changes how many of it. */
  async setItem(offerId: string, input: SetCartItemDto): Promise<CartDto> {
    return this.db.tenant(async (tx) => {
      const { offer } = await this.requireOffer(tx, offerId);
      const suggestedQuantity = sellableQuantity(input.quantity, offer);

      if (suggestedQuantity !== input.quantity) {
        throw new AppError(
          HttpStatus.UNPROCESSABLE_ENTITY,
          'quantity_not_sold',
          `${offer.supplier.name} sells at least ${offer.minQuantity} of this, in steps of ${offer.orderMultiple}`,
          {
            minQuantity: offer.minQuantity,
            orderMultiple: offer.orderMultiple,
            suggestedQuantity,
          },
        );
      }

      const cart = await this.lockCart(tx);
      const lines = await this.linesOf(tx, cart.id);
      const before = lines.find((line) => line.supplierItemId === offerId);
      const price = {
        quantity: input.quantity,
        unitPriceCents: offer.netUnitPriceCents,
        currency: offer.supplier.currency,
      };

      if (
        before?.quantity === price.quantity &&
        before.unitPriceCents === price.unitPriceCents &&
        before.currency === price.currency
      ) {
        return this.toDtoInTx(tx, cart);
      }

      if (!before && lines.length >= MAX_LINES) {
        throw AppError.conflict('cart_full', `A cart holds up to ${MAX_LINES} different items`);
      }

      const { userId } = this.context.requireActor();

      if (before) {
        await tx
          .update(marketplaceCartLines)
          .set({
            ...price,
            updatedAt: new Date(),
            updatedBy: userId,
            version: sql`${marketplaceCartLines.version} + 1`,
          })
          .where(eq(marketplaceCartLines.id, before.id));
      } else {
        await tx.insert(marketplaceCartLines).values({
          ...price,
          id: newId(),
          companyId: cart.companyId,
          cartId: cart.id,
          supplierItemId: offerId,
          createdBy: userId,
          updatedBy: userId,
        });
      }

      await this.audit.record(tx, {
        action: before ? 'marketplace_cart.item_updated' : 'marketplace_cart.item_added',
        targetType: 'marketplace_cart',
        targetId: cart.id,
        before: before ? { quantity: before.quantity } : null,
        after: { quantity: input.quantity },
        metadata: { offerId, sku: offer.sku, supplier: offer.supplier.name },
      });

      return this.toDtoInTx(tx, await this.touch(tx, cart));
    });
  }

  /** Takes an offer out. Already gone is fine, so a retry is safe. */
  async removeItem(offerId: string): Promise<CartDto> {
    return this.db.tenant(async (tx) => {
      const cart = await this.lockCart(tx);
      const [removed] = await tx
        .delete(marketplaceCartLines)
        .where(
          and(
            eq(marketplaceCartLines.cartId, cart.id),
            eq(marketplaceCartLines.supplierItemId, offerId),
          ),
        )
        .returning();

      if (!removed) {
        return this.toDtoInTx(tx, cart);
      }

      await this.audit.record(tx, {
        action: 'marketplace_cart.item_removed',
        targetType: 'marketplace_cart',
        targetId: cart.id,
        before: { quantity: removed.quantity },
        metadata: { offerId },
      });

      return this.toDtoInTx(tx, await this.touch(tx, cart));
    });
  }

  /**
   * Drafts one purchase order per supplier at today's prices and empties those lines from the
   * cart. The cart is locked first, so two checkouts at once can't both order the same lines.
   */
  async checkout(input: CheckoutDto): Promise<CheckoutResultDto> {
    const checkoutId = input.id ?? newId();

    return this.db.tenant(async (tx) => {
      const cart = await this.lockCart(tx);

      if (input.id) {
        const made = await this.orders.listByCheckoutInTx(tx, input.id);

        if (made.length > 0) {
          return { checkoutId, orders: made, cart: await this.toDtoInTx(tx, cart) };
        }
      }

      const current = await this.toDtoInTx(tx, cart);

      if (input.version !== cart.version) {
        throw AppError.versionConflict('cart', current);
      }

      const wanted = input.supplierIds ? new Set(input.supplierIds) : null;
      const groups = current.suppliers.filter((group) => !wanted || wanted.has(group.supplier.id));

      if (groups.length === 0) {
        throw AppError.conflict('cart_empty', 'There is nothing in the cart to check out');
      }

      const problems = groups.flatMap((group) => group.lines.filter((line) => line.problem));

      if (problems.length > 0) {
        throw AppError.conflict(
          'cart_needs_attention',
          'Some items are no longer sold, or not in this quantity. Change or remove them first.',
          {
            items: problems.map((line) => ({
              offerId: line.offerId,
              problem: line.problem,
              suggestedQuantity: line.suggestedQuantity,
            })),
          },
        );
      }

      const orders = await this.orders.createFromCheckoutInTx(tx, {
        checkoutId,
        projectId: input.projectId ?? null,
        shipTo: input.shipTo,
        neededBy: input.neededBy ?? null,
        notes: input.notes ?? null,
        orders: groups.map((group) => ({
          supplierId: group.supplier.id,
          lines: group.lines.map(toPlannedLine),
        })),
      });

      await tx.delete(marketplaceCartLines).where(
        and(
          eq(marketplaceCartLines.cartId, cart.id),
          inArray(
            marketplaceCartLines.supplierItemId,
            groups.flatMap((group) => group.lines.map((line) => line.offerId)),
          ),
        ),
      );
      await this.audit.record(tx, {
        action: 'marketplace_cart.checked_out',
        targetType: 'marketplace_cart',
        targetId: cart.id,
        projectId: input.projectId ?? null,
        metadata: { checkoutId, orderNumbers: orders.map((order) => order.number) },
      });

      return {
        checkoutId,
        orders,
        cart: await this.toDtoInTx(tx, await this.touch(tx, cart)),
      };
    });
  }

  // ---- Internals ----

  private async findCart(tx: Tx): Promise<CartRow | null> {
    const { userId } = this.context.requireActor();
    const [row] = await tx
      .select()
      .from(marketplaceCarts)
      .where(eq(marketplaceCarts.userId, userId));

    return row ?? null;
  }

  /** The caller's cart, made on first use, locked until the transaction ends. */
  private async lockCart(tx: Tx): Promise<CartRow> {
    const { companyId } = this.context.requireTenant();
    const { userId } = this.context.requireActor();

    await tx
      .insert(marketplaceCarts)
      .values({
        id: newId(),
        companyId,
        userId,
        // A cart never used reads as version 0, so making it here must not look like a change.
        version: 0,
        createdBy: userId,
        updatedBy: userId,
      })
      .onConflictDoNothing({ target: [marketplaceCarts.companyId, marketplaceCarts.userId] });

    const [row] = await tx
      .select()
      .from(marketplaceCarts)
      .where(eq(marketplaceCarts.userId, userId))
      .for('update');

    return row!;
  }

  private async touch(tx: Tx, cart: CartRow): Promise<CartRow> {
    const [row] = await tx
      .update(marketplaceCarts)
      .set({
        updatedAt: new Date(),
        updatedBy: this.context.requireActor().userId,
        version: sql`${marketplaceCarts.version} + 1`,
      })
      .where(eq(marketplaceCarts.id, cart.id))
      .returning();

    return row!;
  }

  private linesOf(tx: Tx, cartId: string): Promise<CartLineRow[]> {
    return tx
      .select()
      .from(marketplaceCartLines)
      .where(eq(marketplaceCartLines.cartId, cartId))
      .orderBy(asc(marketplaceCartLines.createdAt), asc(marketplaceCartLines.id));
  }

  /** An offer that can be bought now, with its catalog item. */
  private async requireOffer(
    tx: Tx,
    offerId: string,
  ): Promise<{ offer: SupplierOffer; item: CatalogItem }> {
    const offer = (await this.suppliers.offersByIdInTx(tx, [offerId])).get(offerId);

    if (!offer) {
      throw AppError.notFound('offer');
    }

    const itemId = (offer.fixtureId ?? offer.accessoryId)!;
    const item = (await this.items.findInTx(tx, [itemId])).get(itemId)!;

    if (!offer.available || !item.active) {
      throw new AppError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'offer_unavailable',
        'This supplier no longer sells this item',
      );
    }

    return { offer, item };
  }

  private async toDtoInTx(tx: Tx, cart: CartRow | null): Promise<CartDto> {
    const rows = cart ? await this.linesOf(tx, cart.id) : [];
    const offers = await this.suppliers.offersByIdInTx(
      tx,
      rows.map((row) => row.supplierItemId),
    );
    const items = await this.items.findInTx(
      tx,
      [...offers.values()].map((offer) => (offer.fixtureId ?? offer.accessoryId)!),
    );
    const bySupplier = new Map<string, CartEntry[]>();

    for (const row of rows) {
      const offer = offers.get(row.supplierItemId)!;
      const item = items.get((offer.fixtureId ?? offer.accessoryId)!)!;
      const key = offer.supplier.id;

      bySupplier.set(key, [...(bySupplier.get(key) ?? []), { row, offer, item }]);
    }

    const suppliers = [...bySupplier.values()]
      .map(toSupplierGroup)
      .sort((a, b) => a.supplier.name.localeCompare(b.supplier.name));
    const totals = new Map<string, number>();

    for (const { supplier, subtotalCents } of suppliers) {
      totals.set(supplier.currency, (totals.get(supplier.currency) ?? 0) + subtotalCents);
    }

    return {
      version: cart?.version ?? 0,
      lineCount: rows.length,
      suppliers,
      totals: [...totals].map(([currency, subtotalCents]) => ({ currency, subtotalCents })),
    };
  }
}

function toSupplierGroup(entries: CartEntry[]): CartSupplierDto {
  const { supplier, linked, discountPct } = entries[0]!.offer;
  const lines = entries.map(toCartLine);
  const subtotalCents = lines.reduce(
    (sum, line) => sum + (line.problem === 'unavailable' ? 0 : line.totalCents),
    0,
  );

  return {
    supplier,
    linked,
    discountPct,
    lines,
    subtotalCents,
    belowMinimumCents: Math.max(0, (supplier.minOrderCents ?? 0) - subtotalCents),
  };
}

function toCartLine({ row, offer, item }: CartEntry): CartLineDto {
  const product = (item.fixture ?? item.accessory)!;
  const suggestedQuantity = sellableQuantity(row.quantity, offer);
  const available = offer.available && item.active;
  const changed =
    row.unitPriceCents !== offer.netUnitPriceCents && row.currency === offer.supplier.currency;

  return {
    offerId: offer.id,
    itemType: item.itemType,
    itemId: item.id,
    brandName: product.brand.name,
    model: product.model,
    name: product.name,
    imageUrl: item.fixture?.imageUrl ?? null,
    sku: offer.sku,
    quantity: row.quantity,
    unit: item.accessory?.unit ?? 'each',
    unitPriceCents: offer.netUnitPriceCents,
    previousUnitPriceCents: changed ? row.unitPriceCents : null,
    totalCents: offer.netUnitPriceCents * row.quantity,
    stockStatus: offer.stockStatus,
    leadTimeDays: offer.leadTimeDays,
    problem: !available ? 'unavailable' : suggestedQuantity !== row.quantity ? 'quantity' : null,
    suggestedQuantity: available && suggestedQuantity !== row.quantity ? suggestedQuantity : null,
  };
}

function toPlannedLine(line: CartLineDto): PlannedLine {
  return {
    bomLineId: '',
    itemType: line.itemType,
    fixtureId: line.itemType === 'fixture' ? line.itemId : null,
    accessoryId: line.itemType === 'accessory' ? line.itemId : null,
    description: `${line.brandName} ${line.model} ${line.name}`,
    quantity: line.quantity,
    unit: line.unit,
    sku: line.sku,
    unitPriceCents: line.unitPriceCents,
    totalCents: line.totalCents,
  };
}
