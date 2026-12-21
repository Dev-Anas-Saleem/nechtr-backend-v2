import { Injectable } from '@nestjs/common';
import { asc, eq } from 'drizzle-orm';

import { AppError } from '../../common/errors/app-error.js';
import { DatabaseService, type Tx } from '../../database/database.service.js';
import { plans } from '../../database/schema/index.js';
import type { PlanDto } from './billing.dto.js';

export type PlanRow = typeof plans.$inferSelect;

/** Nechtr's subscription plans. Read by every company; changed by staff (see the admin module). */
@Injectable()
export class PlansService {
  constructor(private readonly db: DatabaseService) {}

  /** The plans a company can choose, cheapest first. */
  async listActive(): Promise<PlanDto[]> {
    const rows = await this.db.tenant((tx) =>
      tx
        .select()
        .from(plans)
        .where(eq(plans.active, true))
        .orderBy(asc(plans.position), asc(plans.monthlyPriceCents)),
    );

    return rows.map(toPlanDto);
  }

  async requireByCodeInTx(tx: Tx, code: string): Promise<PlanRow> {
    const [row] = await tx.select().from(plans).where(eq(plans.code, code));

    if (!row) {
      throw AppError.notFound('plan');
    }

    return row;
  }

  async requireInTx(tx: Tx, id: string): Promise<PlanRow> {
    const [row] = await tx.select().from(plans).where(eq(plans.id, id));

    if (!row) {
      throw AppError.notFound('plan');
    }

    return row;
  }

  async findByStripePriceInTx(tx: Tx, priceId: string): Promise<PlanRow | undefined> {
    const [row] = await tx.select().from(plans).where(eq(plans.stripePriceId, priceId));

    return row;
  }
}

export function toPlanDto(row: PlanRow): PlanDto {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    description: row.description,
    monthlyPriceCents: row.monthlyPriceCents,
    currency: row.currency,
    limits: row.limits,
    purchasable: row.active && row.stripePriceId !== null,
  };
}
