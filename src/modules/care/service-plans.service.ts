import { Injectable } from '@nestjs/common';
import { and, asc, count, eq, sql } from 'drizzle-orm';

import { AppError } from '../../common/errors/app-error.js';
import { newId } from '../../common/ids.js';
import { RequestContext } from '../../common/request-context.js';
import { DatabaseService, type Tx } from '../../database/database.service.js';
import { serviceAgreements, servicePlans } from '../../database/schema/index.js';
import { AuditService } from '../audit/audit.service.js';
import { CompanySettingsService } from '../companies/company-settings.service.js';
import type { CreateServicePlanDto, ServicePlanDto, UpdateServicePlanDto } from './service.dto.js';

export type ServicePlanRow = typeof servicePlans.$inferSelect;

/**
 * The maintenance plans a company sells. Agreements keep a copy of the plan as signed up, so
 * editing a plan only changes new sign-ups. A plan that was ever sold is switched off rather
 * than deleted.
 */
@Injectable()
export class ServicePlansService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly context: RequestContext,
    private readonly settings: CompanySettingsService,
  ) {}

  async list(includeInactive: boolean): Promise<ServicePlanDto[]> {
    return this.db.tenant(async (tx) => {
      const rows = await tx
        .select()
        .from(servicePlans)
        .where(includeInactive ? undefined : eq(servicePlans.active, true))
        .orderBy(asc(servicePlans.priceCents), asc(servicePlans.name));

      return this.toDtos(tx, rows);
    });
  }

  async get(id: string): Promise<ServicePlanDto> {
    return this.db.tenant(
      async (tx) => (await this.toDtos(tx, [await this.requireInTx(tx, id)]))[0]!,
    );
  }

  async create(input: CreateServicePlanDto): Promise<ServicePlanDto> {
    const { companyId } = this.context.requireTenant();
    const userId = this.context.requireActor().userId;

    return this.db.tenant(async (tx) => {
      const [created] = await tx
        .insert(servicePlans)
        .values({
          id: newId(),
          companyId,
          name: input.name,
          description: input.description ?? null,
          visitsPerYear: input.visitsPerYear,
          priceCents: input.priceCents,
          termMonths: input.termMonths ?? 12,
          checklist: input.checklist ?? [],
          createdBy: userId,
          updatedBy: userId,
        })
        .returning();

      await this.audit.record(tx, {
        action: 'service_plan.created',
        targetType: 'service_plan',
        targetId: created!.id,
        after: pickAudited(created!),
      });

      return (await this.toDtos(tx, [created!]))[0]!;
    });
  }

  async update(id: string, input: UpdateServicePlanDto): Promise<ServicePlanDto> {
    return this.db.tenant(async (tx) => {
      const before = await this.requireInTx(tx, id, true);

      if (before.version !== input.version) {
        throw AppError.versionConflict('service plan', (await this.toDtos(tx, [before]))[0]);
      }

      const [after] = await tx
        .update(servicePlans)
        .set({
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.description !== undefined ? { description: input.description } : {}),
          ...(input.visitsPerYear !== undefined ? { visitsPerYear: input.visitsPerYear } : {}),
          ...(input.priceCents !== undefined ? { priceCents: input.priceCents } : {}),
          ...(input.termMonths !== undefined ? { termMonths: input.termMonths } : {}),
          ...(input.checklist !== undefined ? { checklist: input.checklist } : {}),
          ...(input.active !== undefined ? { active: input.active } : {}),
          updatedAt: new Date(),
          updatedBy: this.context.requireActor().userId,
          version: sql`${servicePlans.version} + 1`,
        })
        .where(eq(servicePlans.id, id))
        .returning();

      await this.audit.record(tx, {
        action: 'service_plan.updated',
        targetType: 'service_plan',
        targetId: id,
        before: pickAudited(before),
        after: pickAudited(after!),
      });

      return (await this.toDtos(tx, [after!]))[0]!;
    });
  }

  /** Deletes a plan nobody signed up to; 409 `plan_in_use` otherwise (switch it off instead). */
  async remove(id: string): Promise<void> {
    await this.db.tenant(async (tx) => {
      const plan = await this.requireInTx(tx, id, true);
      const [used] = await tx
        .select({ n: count() })
        .from(serviceAgreements)
        .where(eq(serviceAgreements.planId, id));

      if ((used?.n ?? 0) > 0) {
        throw AppError.conflict(
          'plan_in_use',
          'Clients signed up to this plan. Switch it off instead (active: false).',
        );
      }

      await tx.delete(servicePlans).where(eq(servicePlans.id, id));
      await this.audit.record(tx, {
        action: 'service_plan.deleted',
        targetType: 'service_plan',
        targetId: id,
        before: pickAudited(plan),
      });
    });
  }

  async requireInTx(tx: Tx, id: string, forUpdate = false): Promise<ServicePlanRow> {
    const query = tx.select().from(servicePlans).where(eq(servicePlans.id, id));
    const [row] = forUpdate ? await query.for('update') : await query;

    if (!row) {
      throw AppError.notFound('service_plan');
    }

    return row;
  }

  private async toDtos(tx: Tx, rows: ServicePlanRow[]): Promise<ServicePlanDto[]> {
    const settings = await this.settings.getInTx(tx);
    const counts = new Map(
      (
        await tx
          .select({ planId: serviceAgreements.planId, n: count() })
          .from(serviceAgreements)
          .where(and(eq(serviceAgreements.status, 'active')))
          .groupBy(serviceAgreements.planId)
      ).map((row) => [row.planId, row.n]),
    );

    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      description: row.description,
      visitsPerYear: row.visitsPerYear,
      priceCents: row.priceCents,
      currency: settings.currency,
      termMonths: row.termMonths,
      checklist: row.checklist,
      active: row.active,
      activeAgreements: counts.get(row.id) ?? 0,
      version: row.version,
    }));
  }
}

function pickAudited(row: ServicePlanRow): Record<string, unknown> {
  return {
    name: row.name,
    description: row.description,
    visitsPerYear: row.visitsPerYear,
    priceCents: row.priceCents,
    termMonths: row.termMonths,
    checklist: row.checklist,
    active: row.active,
  };
}
