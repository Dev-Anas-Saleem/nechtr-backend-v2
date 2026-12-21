import { HttpStatus, Injectable } from '@nestjs/common';
import {
  and,
  count,
  desc,
  eq,
  gte,
  ilike,
  inArray,
  isNotNull,
  isNull,
  like,
  lt,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';

import { AppError } from '../../common/errors/app-error.js';
import { decodeCursor, toPage } from '../../common/http/cursor.js';
import { escapeLike } from '../../common/like.js';
import { RequestContext } from '../../common/request-context.js';
import { DatabaseService, type Tx } from '../../database/database.service.js';
import {
  auditEvents,
  companies,
  companyMemberships,
  companySubscriptions,
  customers,
  payments,
  plans,
  projects,
  usageCounters,
  users,
} from '../../database/schema/index.js';
import { AuditService } from '../audit/audit.service.js';
import { isPlatformRole, type PlatformRole } from '../authz/permissions.js';
import { usagePeriod } from '../billing/entitlements.js';
import { SubscriptionsService } from '../billing/subscriptions.service.js';
import { PaymentAccountsService } from '../payments/payment-accounts.service.js';
import type {
  AdminAuditPageDto,
  AdminAuditQueryDto,
  AdminCompanyDetailDto,
  AdminCompanyPageDto,
  AdminCompanyQueryDto,
  AdminMetricsDto,
  AdminUserDto,
  SetSubscriptionDto,
} from './admin.dto.js';

const DAY_MS = 86_400_000;

/**
 * Nechtr staff tools (web admin app): every company, their plan and usage, suspending a company,
 * giving a plan by hand, staff roles, platform numbers and the audit log across companies. All
 * of it is deliberately cross-company, so it uses the system database role, and every change
 * (and every look at one company's details) is audited.
 */
@Injectable()
export class AdminService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly context: RequestContext,
    private readonly subscriptions: SubscriptionsService,
    private readonly paymentAccounts: PaymentAccountsService,
  ) {}

  // ---- Companies ----

  async listCompanies(query: AdminCompanyQueryDto): Promise<AdminCompanyPageDto> {
    const filters: SQL[] = [isNull(companies.deletedAt)];

    if (query.q) {
      filters.push(ilike(companies.name, `%${escapeLike(query.q)}%`));
    }

    if (query.subscription === 'none') {
      filters.push(isNull(companySubscriptions.companyId));
    } else if (query.subscription) {
      filters.push(eq(companySubscriptions.status, query.subscription));
    }

    if (query.suspended) {
      filters.push(
        query.suspended === 'true'
          ? isNotNull(companies.suspendedAt)
          : isNull(companies.suspendedAt),
      );
    }

    if (query.cursor) {
      const { at, id } = decodeCursor(query.cursor);

      filters.push(
        or(lt(companies.createdAt, at), and(eq(companies.createdAt, at), lt(companies.id, id)))!,
      );
    }

    const rows = await this.db.system((tx) =>
      tx
        .select({
          id: companies.id,
          name: companies.name,
          createdAt: companies.createdAt,
          suspendedAt: companies.suspendedAt,
          plan: plans.code,
          subscriptionStatus: companySubscriptions.status,
          memberCount: sql<number>`(
            SELECT count(*)::int FROM ${companyMemberships}
            WHERE ${companyMemberships.companyId} = ${companies.id}
              AND ${companyMemberships.status} = 'active'
          )`,
        })
        .from(companies)
        .leftJoin(companySubscriptions, eq(companySubscriptions.companyId, companies.id))
        .leftJoin(plans, eq(plans.id, companySubscriptions.planId))
        .where(and(...filters))
        .orderBy(desc(companies.createdAt), desc(companies.id))
        .limit(query.limit + 1),
    );

    return toPage(rows, query.limit, (row) => ({ at: row.createdAt, id: row.id }));
  }

  async getCompany(companyId: string): Promise<AdminCompanyDetailDto> {
    return this.db.system(async (tx) => {
      const [company] = await tx
        .select()
        .from(companies)
        .where(and(eq(companies.id, companyId), isNull(companies.deletedAt)));

      if (!company) {
        throw AppError.notFound('company');
      }

      const members = await tx
        .select({
          userId: users.id,
          email: users.email,
          displayName: users.displayName,
          role: companyMemberships.role,
          status: companyMemberships.status,
        })
        .from(companyMemberships)
        .innerJoin(users, eq(users.id, companyMemberships.userId))
        .where(eq(companyMemberships.companyId, companyId))
        .orderBy(companyMemberships.createdAt);
      const active = members.filter((member) => member.status === 'active').length;
      const subscription = await this.subscriptions.ensureInTx(tx, companyId);
      const account = await this.paymentAccounts.findInTx(tx, companyId);
      const [projectCount] = await tx
        .select({ value: count() })
        .from(projects)
        .where(and(eq(projects.companyId, companyId), isNull(projects.deletedAt)));
      const [customerCount] = await tx
        .select({ value: count() })
        .from(customers)
        .where(and(eq(customers.companyId, companyId), isNull(customers.deletedAt)));
      const [paid] = await tx
        .select({
          value: sql<number>`coalesce(sum(${payments.amountCents} - ${payments.refundedCents}), 0)::int`,
        })
        .from(payments)
        .where(
          and(
            eq(payments.companyId, companyId),
            inArray(payments.status, ['succeeded', 'refunded']),
          ),
        );
      const subscriptionDto = await this.subscriptions.toDtoInTx(tx, subscription, active);

      // Staff looking into one company's data is itself worth a record.
      await this.audit.record(tx, {
        companyId,
        action: 'admin.company_viewed',
        targetType: 'company',
        targetId: companyId,
      });

      return {
        id: company.id,
        name: company.name,
        memberCount: active,
        plan: subscriptionDto.plan.code,
        subscriptionStatus: subscription.status,
        suspendedAt: company.suspendedAt,
        suspendedReason: company.suspendedReason,
        createdAt: company.createdAt,
        members,
        subscription: subscriptionDto,
        paymentAccount: this.paymentAccounts.toDto(account),
        counts: {
          projects: projectCount?.value ?? 0,
          customers: customerCount?.value ?? 0,
          paymentsCents: paid?.value ?? 0,
        },
      };
    });
  }

  /** Members can't use a suspended company (403 company_suspended); its data is kept. */
  async suspend(companyId: string, reason: string): Promise<AdminCompanyDetailDto> {
    await this.db.system(async (tx) => {
      const company = await this.requireCompany(tx, companyId);

      if (company.suspendedAt) {
        throw AppError.conflict('company_already_suspended', 'This company is already suspended');
      }

      await tx
        .update(companies)
        .set({ suspendedAt: new Date(), suspendedReason: reason, updatedAt: new Date() })
        .where(eq(companies.id, companyId));
      await this.audit.record(tx, {
        companyId,
        action: 'company.suspended',
        targetType: 'company',
        targetId: companyId,
        metadata: { reason },
      });
    });

    return this.getCompany(companyId);
  }

  async reactivate(companyId: string): Promise<AdminCompanyDetailDto> {
    await this.db.system(async (tx) => {
      const company = await this.requireCompany(tx, companyId);

      if (!company.suspendedAt) {
        return;
      }

      await tx
        .update(companies)
        .set({ suspendedAt: null, suspendedReason: null, updatedAt: new Date() })
        .where(eq(companies.id, companyId));
      await this.audit.record(tx, {
        companyId,
        action: 'company.reactivated',
        targetType: 'company',
        targetId: companyId,
        metadata: { suspendedSince: company.suspendedAt, reason: company.suspendedReason },
      });
    });

    return this.getCompany(companyId);
  }

  async setSubscription(
    companyId: string,
    input: SetSubscriptionDto,
  ): Promise<AdminCompanyDetailDto> {
    const until = input.until ? new Date(input.until) : null;

    if (until && until.getTime() <= Date.now()) {
      throw new AppError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'until_in_past',
        'until must be in the future',
      );
    }

    await this.db.system(async (tx) => {
      await this.requireCompany(tx, companyId);
      await this.subscriptions.setManuallyInTx(tx, companyId, {
        planCode: input.planCode,
        status: input.status,
        until,
      });
    });

    return this.getCompany(companyId);
  }

  // ---- Staff ----

  async findUsers(email: string): Promise<AdminUserDto[]> {
    return this.db.system(async (tx) => {
      const found = await tx
        .select()
        .from(users)
        .where(like(sql`lower(${users.email})`, `${escapeLike(email.toLowerCase())}%`))
        .orderBy(users.email)
        .limit(20);

      return Promise.all(found.map(async (user) => this.toUserDto(tx, user)));
    });
  }

  /** Gives or takes Nechtr staff access. Nobody can change their own. */
  async setPlatformRole(userId: string, role: PlatformRole | null): Promise<AdminUserDto> {
    const actor = this.context.requireActor();

    if (actor.userId === userId) {
      throw AppError.conflict(
        'cannot_change_own_role',
        'Ask another super admin to change your role',
      );
    }

    return this.db.system(async (tx) => {
      const [before] = await tx.select().from(users).where(eq(users.id, userId)).for('update');

      if (!before) {
        throw AppError.notFound('user');
      }

      const [after] = await tx
        .update(users)
        .set({ platformRole: role, updatedAt: new Date() })
        .where(eq(users.id, userId))
        .returning();

      await this.audit.record(tx, {
        companyId: null,
        action: 'user.platform_role_changed',
        targetType: 'user',
        targetId: userId,
        before: { platformRole: before.platformRole },
        after: { platformRole: role },
        metadata: { email: before.email },
      });

      return this.toUserDto(tx, after!);
    });
  }

  // ---- Platform numbers and history ----

  async metrics(): Promise<AdminMetricsDto> {
    const period = usagePeriod();
    const monthStart = new Date(`${period}-01T00:00:00Z`);

    return this.db.system(async (tx) => {
      const [companyCounts] = await tx
        .select({
          total: count(),
          recent: sql<number>`count(*) FILTER (WHERE ${companies.createdAt} >= ${new Date(Date.now() - 30 * DAY_MS).toISOString()}::timestamptz)::int`,
          suspended: sql<number>`count(*) FILTER (WHERE ${companies.suspendedAt} IS NOT NULL)::int`,
        })
        .from(companies)
        .where(isNull(companies.deletedAt));
      const subscriptionCounts = await tx
        .select({ status: companySubscriptions.status, count: count() })
        .from(companySubscriptions)
        .groupBy(companySubscriptions.status);
      const [mrr] = await tx
        .select({ value: sql<number>`coalesce(sum(${plans.monthlyPriceCents}), 0)::int` })
        .from(companySubscriptions)
        .innerJoin(plans, eq(plans.id, companySubscriptions.planId))
        .where(
          and(
            inArray(companySubscriptions.status, ['active', 'past_due']),
            isNotNull(companySubscriptions.stripeSubscriptionId),
          ),
        );
      const usage = await tx
        .select({
          metric: usageCounters.metric,
          total: sql<number>`sum(${usageCounters.count})::int`,
        })
        .from(usageCounters)
        .where(eq(usageCounters.period, period))
        .groupBy(usageCounters.metric);
      const [clientPayments] = await tx
        .select({
          cents: sql<number>`coalesce(sum(${payments.amountCents} - ${payments.refundedCents}), 0)::int`,
          count: count(),
          fees: sql<number>`coalesce(sum(${payments.platformFeeCents}), 0)::int`,
        })
        .from(payments)
        .where(
          and(
            inArray(payments.status, ['succeeded', 'refunded']),
            gte(payments.receivedAt, monthStart),
          ),
        );

      return {
        period,
        companies: companyCounts?.total ?? 0,
        newCompanies: companyCounts?.recent ?? 0,
        suspendedCompanies: companyCounts?.suspended ?? 0,
        subscriptions: subscriptionCounts,
        mrrCents: mrr?.value ?? 0,
        renders: usage.find((row) => row.metric === 'render')?.total ?? 0,
        videos: usage.find((row) => row.metric === 'video')?.total ?? 0,
        clientPaymentsCents: clientPayments?.cents ?? 0,
        clientPaymentsCount: clientPayments?.count ?? 0,
        platformFeesCents: clientPayments?.fees ?? 0,
      };
    });
  }

  /** The audit log across companies, newest first. */
  async auditLog(query: AdminAuditQueryDto): Promise<AdminAuditPageDto> {
    const filters: SQL[] = [];

    if (query.companyId) {
      filters.push(eq(auditEvents.companyId, query.companyId));
    }

    if (query.platformOnly === 'true') {
      filters.push(isNull(auditEvents.companyId));
    }

    if (query.action) {
      filters.push(
        query.action.endsWith('.')
          ? like(auditEvents.action, `${escapeLike(query.action)}%`)
          : eq(auditEvents.action, query.action),
      );
    }

    if (query.cursor) {
      const { at, id } = decodeCursor(query.cursor);

      filters.push(
        or(
          lt(auditEvents.occurredAt, at),
          and(eq(auditEvents.occurredAt, at), lt(auditEvents.id, id)),
        )!,
      );
    }

    const rows = await this.db.system((tx) =>
      tx
        .select()
        .from(auditEvents)
        .where(filters.length > 0 ? and(...filters) : undefined)
        .orderBy(desc(auditEvents.occurredAt), desc(auditEvents.id))
        .limit(query.limit + 1),
    );
    const page = toPage(rows, query.limit, (row) => ({ at: row.occurredAt, id: row.id }));

    return {
      items: page.items.map((row) => ({
        id: row.id,
        occurredAt: row.occurredAt,
        companyId: row.companyId,
        actorType: row.actorType,
        actorUserId: row.actorUserId,
        action: row.action,
        targetType: row.targetType,
        targetId: row.targetId,
        changes: row.changes,
        metadata: row.metadata,
      })),
      nextCursor: page.nextCursor,
    };
  }

  // ---- Internals ----

  private async requireCompany(tx: Tx, companyId: string): Promise<typeof companies.$inferSelect> {
    const [company] = await tx
      .select()
      .from(companies)
      .where(and(eq(companies.id, companyId), isNull(companies.deletedAt)))
      .for('update');

    if (!company) {
      throw AppError.notFound('company');
    }

    return company;
  }

  private async toUserDto(tx: Tx, user: typeof users.$inferSelect): Promise<AdminUserDto> {
    const memberships = await tx
      .select({
        companyId: companies.id,
        companyName: companies.name,
        role: companyMemberships.role,
        status: companyMemberships.status,
      })
      .from(companyMemberships)
      .innerJoin(companies, eq(companies.id, companyMemberships.companyId))
      .where(eq(companyMemberships.userId, user.id));

    return {
      id: user.id,
      email: user.email,
      displayName: user.displayName,
      platformRole: isPlatformRole(user.platformRole) ? user.platformRole : null,
      memberships,
      createdAt: user.createdAt,
    };
  }
}
