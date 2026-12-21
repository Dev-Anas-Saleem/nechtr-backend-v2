import { Injectable } from '@nestjs/common';
import { asc, eq, sql } from 'drizzle-orm';

import { AppError } from '../../common/errors/app-error.js';
import { newId } from '../../common/ids.js';
import { RequestContext } from '../../common/request-context.js';
import { DatabaseService, type Tx } from '../../database/database.service.js';
import { plans, type PlanLimits } from '../../database/schema/index.js';
import { AuditService } from '../audit/audit.service.js';
import type { AdminPlanDto, CreatePlanDto, PlanDto, UpdatePlanDto } from './billing.dto.js';

export type PlanRow = typeof plans.$inferSelect;

/** Nechtr's subscription plans. Read by every company; changed by staff (see the admin module). */
@Injectable()
export class PlansService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly context: RequestContext,
  ) {}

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

  // ---- Staff (admin app): platform data, so the system role and platform audit events ----

  async listAll(): Promise<AdminPlanDto[]> {
    const rows = await this.db.system((tx) =>
      tx.select().from(plans).orderBy(asc(plans.position), asc(plans.monthlyPriceCents)),
    );

    return rows.map(toAdminPlanDto);
  }

  async create(input: CreatePlanDto): Promise<AdminPlanDto> {
    const actor = this.context.requireActor();

    return this.db.system(async (tx) => {
      const [existing] = await tx.select().from(plans).where(eq(plans.code, input.code));

      if (existing) {
        throw AppError.conflict('plan_code_taken', `A plan with code "${input.code}" exists`);
      }

      await this.requirePriceFree(tx, input.stripePriceId);

      const [created] = await tx
        .insert(plans)
        .values({
          id: newId(),
          code: input.code,
          name: input.name,
          description: input.description ?? null,
          monthlyPriceCents: input.monthlyPriceCents,
          stripePriceId: input.stripePriceId ?? null,
          limits: toLimits(input.limits),
          position: input.position ?? 0,
          createdBy: actor.userId,
          updatedBy: actor.userId,
        })
        .returning();

      await this.audit.record(tx, {
        companyId: null,
        action: 'plan.created',
        targetType: 'plan',
        targetId: created!.id,
        after: audited(created!),
      });

      return toAdminPlanDto(created!);
    });
  }

  async update(id: string, input: UpdatePlanDto): Promise<AdminPlanDto> {
    const actor = this.context.requireActor();

    return this.db.system(async (tx) => {
      const [before] = await tx.select().from(plans).where(eq(plans.id, id)).for('update');

      if (!before) {
        throw AppError.notFound('plan');
      }

      if (before.version !== input.version) {
        throw AppError.versionConflict('plan', toAdminPlanDto(before));
      }

      if (input.stripePriceId && input.stripePriceId !== before.stripePriceId) {
        await this.requirePriceFree(tx, input.stripePriceId);
      }

      const [after] = await tx
        .update(plans)
        .set({
          name: input.name ?? before.name,
          description: input.description ?? before.description,
          monthlyPriceCents: input.monthlyPriceCents ?? before.monthlyPriceCents,
          stripePriceId: input.stripePriceId ?? before.stripePriceId,
          limits: input.limits ? toLimits(input.limits) : before.limits,
          position: input.position ?? before.position,
          active: input.active ?? before.active,
          updatedAt: new Date(),
          updatedBy: actor.userId,
          version: sql`${plans.version} + 1`,
        })
        .where(eq(plans.id, id))
        .returning();

      await this.audit.record(tx, {
        companyId: null,
        action: 'plan.updated',
        targetType: 'plan',
        targetId: id,
        before: audited(before),
        after: audited(after!),
      });

      return toAdminPlanDto(after!);
    });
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

  private async requirePriceFree(tx: Tx, priceId: string | undefined): Promise<void> {
    if (priceId && (await this.findByStripePriceInTx(tx, priceId))) {
      throw AppError.conflict('stripe_price_taken', 'Another plan uses this Stripe price');
    }
  }

  async findByStripePriceInTx(tx: Tx, priceId: string): Promise<PlanRow | undefined> {
    const [row] = await tx.select().from(plans).where(eq(plans.stripePriceId, priceId));

    return row;
  }
}

function audited(row: PlanRow): Record<string, unknown> {
  return {
    code: row.code,
    name: row.name,
    monthlyPriceCents: row.monthlyPriceCents,
    stripePriceId: row.stripePriceId,
    limits: row.limits,
    active: row.active,
  };
}

function toLimits(input: PlanLimits): PlanLimits {
  return {
    seats: input.seats,
    rendersPerMonth: input.rendersPerMonth,
    videosPerMonth: input.videosPerMonth,
  };
}

export function toAdminPlanDto(row: PlanRow): AdminPlanDto {
  const plan = toPlanDto(row);

  return {
    id: plan.id,
    code: plan.code,
    name: plan.name,
    description: plan.description,
    monthlyPriceCents: plan.monthlyPriceCents,
    currency: plan.currency,
    limits: plan.limits,
    purchasable: plan.purchasable,
    stripePriceId: row.stripePriceId,
    active: row.active,
    position: row.position,
    version: row.version,
  };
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
