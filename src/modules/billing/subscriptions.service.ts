import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { and, count, eq, gt, isNull, sql } from 'drizzle-orm';

import { AppError } from '../../common/errors/app-error.js';
import { RequestContext } from '../../common/request-context.js';
import { APP_ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.js';
import { DatabaseService, type Tx } from '../../database/database.service.js';
import {
  companyInvites,
  companyMemberships,
  companySubscriptions,
  USAGE_METRICS,
  usageCounters,
  type UsageMetric,
} from '../../database/schema/index.js';
import { AuditService } from '../audit/audit.service.js';
import { CompaniesService } from '../companies/companies.service.js';
import { StripeGateway } from '../stripe/stripe.gateway.js';
import type { StripeRedirectDto, SubscriptionDto } from './billing.dto.js';
import { fromStripeStatus, isSubscriptionActive, limitFor, usagePeriod } from './entitlements.js';
import { PlansService, toPlanDto } from './plans.service.js';

export type SubscriptionRow = typeof companySubscriptions.$inferSelect;

const DAY_MS = 86_400_000;

/** The parts of a Stripe subscription object Nechtr reads from webhooks. */
export interface StripeSubscriptionObject {
  id: string;
  customer: string | { id: string };
  status: string;
  cancel_at_period_end?: boolean;
  canceled_at?: number | null;
  trial_end?: number | null;
  items?: { data?: { price?: { id?: string }; current_period_end?: number }[] };
}

/**
 * A company's Nechtr subscription (Stripe Billing): the trial every company starts with, paying
 * through Stripe Checkout, managing it in Stripe's portal, and the usage the plan limits.
 */
@Injectable()
export class SubscriptionsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly context: RequestContext,
    private readonly plans: PlansService,
    private readonly companies: CompaniesService,
    private readonly stripe: StripeGateway,
    @Inject(APP_ENV) private readonly env: Env,
  ) {}

  async getCurrent(): Promise<SubscriptionDto> {
    return this.db.tenant(async (tx) => this.toDtoInTx(tx, await this.ensureInTx(tx)));
  }

  /**
   * Stripe Checkout for a plan. The company's Stripe customer is made on first use; an unused
   * trial carries over, so subscribing early never costs trial days.
   */
  async startCheckout(planCode: string): Promise<StripeRedirectDto> {
    const { companyId } = this.context.requireTenant();
    const actor = this.context.requireActor();
    const company = await this.companies.getCurrent();
    const { row, plan } = await this.db.tenant(async (tx) => ({
      row: await this.ensureInTx(tx),
      plan: await this.plans.requireByCodeInTx(tx, planCode),
    }));

    if (!plan.active || !plan.stripePriceId) {
      throw AppError.conflict(
        'plan_not_purchasable',
        `The ${plan.name} plan can't be bought online yet. Contact Nechtr.`,
      );
    }

    if (row.stripeSubscriptionId && ['active', 'past_due', 'trialing'].includes(row.status)) {
      throw AppError.conflict(
        'already_subscribed',
        'This company already has a subscription. Change the plan in the billing portal.',
      );
    }

    const customerId = await this.ensureCustomer(row, company.name, actor.email ?? null);
    const metadata = { companyId, planId: plan.id };
    const base = this.env.WEB_APP_URL.replace(/\/+$/, '');
    const session = await this.stripe.createSubscriptionCheckout({
      customerId,
      priceId: plan.stripePriceId,
      trialEnd: row.status === 'trialing' ? row.trialEndsAt : null,
      successUrl: `${base}/settings/billing?checkout=success&session_id={CHECKOUT_SESSION_ID}`,
      cancelUrl: `${base}/settings/billing?checkout=cancelled`,
      metadata,
    });

    await this.db.tenant((tx) =>
      this.audit.record(tx, {
        action: 'billing.checkout_started',
        targetType: 'company_subscription',
        targetId: companyId,
        metadata: { planCode: plan.code, sessionId: session.id },
      }),
    );

    return { url: session.url, sessionId: session.id };
  }

  /** Stripe's billing portal: card, plan change, cancelling, Nechtr's invoices. */
  async openPortal(): Promise<StripeRedirectDto> {
    const row = await this.db.tenant((tx) => this.ensureInTx(tx));

    if (!row.stripeCustomerId) {
      throw AppError.conflict(
        'no_billing_account',
        'Choose a plan first; the billing portal opens once you have subscribed.',
      );
    }

    const base = this.env.WEB_APP_URL.replace(/\/+$/, '');

    return {
      url: await this.stripe.createBillingPortal(row.stripeCustomerId, `${base}/settings/billing`),
    };
  }

  /**
   * The company's subscription row, starting the free trial the first time it is needed. Runs
   * in the caller's transaction, for the current company unless staff name another.
   */
  async ensureInTx(
    tx: Tx,
    companyId = this.context.requireTenant().companyId,
  ): Promise<SubscriptionRow> {
    const [existing] = await tx
      .select()
      .from(companySubscriptions)
      .where(eq(companySubscriptions.companyId, companyId));

    if (existing) {
      return existing;
    }

    const plan = await this.plans.requireByCodeInTx(tx, this.env.BILLING_TRIAL_PLAN);

    await tx
      .insert(companySubscriptions)
      .values({
        companyId,
        planId: plan.id,
        status: 'trialing',
        trialEndsAt: new Date(Date.now() + this.env.BILLING_TRIAL_DAYS * DAY_MS),
      })
      .onConflictDoNothing();

    const [row] = await tx
      .select()
      .from(companySubscriptions)
      .where(eq(companySubscriptions.companyId, companyId));

    return row!;
  }

  /**
   * Copies a Stripe subscription onto the company's row (from a webhook, in the company's
   * transaction). Ignores events older than the last one applied, and a cancelled old
   * subscription once a newer one has replaced it.
   */
  async applyStripeSubscriptionInTx(
    tx: Tx,
    subscription: StripeSubscriptionObject,
    eventCreatedAt: Date,
  ): Promise<{ applied: boolean; reason?: string }> {
    const before = await this.ensureInTx(tx);
    const status = fromStripeStatus(subscription.status);

    if (before.stripeSyncedAt && before.stripeSyncedAt.getTime() > eventCreatedAt.getTime()) {
      return { applied: false, reason: 'older than the last event applied' };
    }

    if (
      before.stripeSubscriptionId &&
      before.stripeSubscriptionId !== subscription.id &&
      status === 'canceled'
    ) {
      return { applied: false, reason: 'an older subscription ended' };
    }

    const item = subscription.items?.data?.[0];
    const plan = item?.price?.id
      ? await this.plans.findByStripePriceInTx(tx, item.price.id)
      : undefined;
    const customer =
      typeof subscription.customer === 'string' ? subscription.customer : subscription.customer.id;
    const seconds = (value: number | null | undefined) => (value ? new Date(value * 1000) : null);
    const [after] = await tx
      .update(companySubscriptions)
      .set({
        planId: plan?.id ?? before.planId,
        status,
        stripeCustomerId: customer,
        stripeSubscriptionId: subscription.id,
        trialEndsAt: status === 'trialing' ? seconds(subscription.trial_end) : before.trialEndsAt,
        currentPeriodEnd: seconds(item?.current_period_end),
        cancelAtPeriodEnd: subscription.cancel_at_period_end ?? false,
        canceledAt: seconds(subscription.canceled_at),
        compedUntil: null,
        stripeSyncedAt: eventCreatedAt,
        updatedAt: new Date(),
        updatedBy: null,
        version: sql`${companySubscriptions.version} + 1`,
      })
      .where(eq(companySubscriptions.companyId, before.companyId))
      .returning();

    await this.audit.record(tx, {
      action: 'subscription.synced',
      targetType: 'company_subscription',
      targetId: before.companyId,
      before: snapshot(before),
      after: snapshot(after!),
      metadata: { stripeSubscriptionId: subscription.id },
    });

    return { applied: true };
  }

  /**
   * Staff only (admin app, system transaction): put a company on a plan by hand, free until a
   * date (comped) or as a longer trial. Refused while a Stripe subscription is live, which must
   * be changed in Stripe so the two never disagree.
   */
  async setManuallyInTx(
    tx: Tx,
    companyId: string,
    input: { planCode: string; status: 'comped' | 'trialing'; until: Date | null },
  ): Promise<SubscriptionRow> {
    const before = await this.ensureInTx(tx, companyId);
    const plan = await this.plans.requireByCodeInTx(tx, input.planCode);

    if (before.stripeSubscriptionId && ['active', 'past_due', 'trialing'].includes(before.status)) {
      throw AppError.conflict(
        'has_stripe_subscription',
        'This company pays through Stripe. Change or cancel the subscription in Stripe first.',
      );
    }

    if (input.status === 'trialing' && !input.until) {
      throw new AppError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'trial_end_required',
        'Give the date the trial ends',
      );
    }

    const [after] = await tx
      .update(companySubscriptions)
      .set({
        planId: plan.id,
        status: input.status,
        trialEndsAt: input.status === 'trialing' ? input.until : null,
        compedUntil: input.status === 'comped' ? input.until : null,
        updatedAt: new Date(),
        updatedBy: this.context.actor?.userId ?? null,
        version: sql`${companySubscriptions.version} + 1`,
      })
      .where(eq(companySubscriptions.companyId, companyId))
      .returning();

    await this.audit.record(tx, {
      companyId,
      action: 'subscription.set_by_staff',
      targetType: 'company_subscription',
      targetId: companyId,
      before: snapshot(before),
      after: snapshot(after!),
    });

    return after!;
  }

  /**
   * For closing a company (worker, across companies on purpose): ends a paid subscription at
   * Stripe now and records it. Does nothing when there is none, so it can be retried.
   */
  async cancelForClosedCompany(companyId: string): Promise<void> {
    const [row] = await this.db.system((tx) =>
      tx.select().from(companySubscriptions).where(eq(companySubscriptions.companyId, companyId)),
    );

    if (!row?.stripeSubscriptionId || row.status === 'canceled') {
      return;
    }

    await this.stripe.cancelSubscription(row.stripeSubscriptionId);
    await this.db.system(async (tx) => {
      const [after] = await tx
        .update(companySubscriptions)
        .set({
          status: 'canceled',
          canceledAt: new Date(),
          cancelAtPeriodEnd: false,
          updatedAt: new Date(),
          version: sql`${companySubscriptions.version} + 1`,
        })
        .where(eq(companySubscriptions.companyId, companyId))
        .returning();

      await this.audit.record(tx, {
        companyId,
        action: 'subscription.cancelled_company_closed',
        targetType: 'company_subscription',
        targetId: companyId,
        before: snapshot(row),
        after: snapshot(after!),
      });
    });
  }

  /** For Stripe webhooks: whose Stripe customer this is (a deliberate cross-company lookup). */
  async findCompanyByCustomer(customerId: string): Promise<string | null> {
    const [row] = await this.db.system((tx) =>
      tx
        .select({ companyId: companySubscriptions.companyId })
        .from(companySubscriptions)
        .where(eq(companySubscriptions.stripeCustomerId, customerId)),
    );

    return row?.companyId ?? null;
  }

  /** The company's usage this month against its plan, for every metered thing. */
  async usageInTx(tx: Tx, row: SubscriptionRow): Promise<SubscriptionDto['usage']> {
    const plan = await this.plans.requireInTx(tx, row.planId);
    const period = usagePeriod();
    const counts = await tx
      .select()
      .from(usageCounters)
      .where(and(eq(usageCounters.companyId, row.companyId), eq(usageCounters.period, period)));

    return USAGE_METRICS.map((metric: UsageMetric) => ({
      metric,
      used: counts.find((count) => count.metric === metric)?.count ?? 0,
      limit: limitFor(plan.limits, metric),
    }));
  }

  /** Seats taken: active members, and open invites, which hold a seat for whoever accepts. */
  async seatsInTx(tx: Tx, companyId: string): Promise<{ used: number; invited: number }> {
    const [members] = await tx
      .select({ value: count() })
      .from(companyMemberships)
      .where(
        and(eq(companyMemberships.companyId, companyId), eq(companyMemberships.status, 'active')),
      );
    const [invites] = await tx
      .select({ value: count() })
      .from(companyInvites)
      .where(
        and(
          eq(companyInvites.companyId, companyId),
          isNull(companyInvites.acceptedAt),
          isNull(companyInvites.declinedAt),
          isNull(companyInvites.revokedAt),
          gt(companyInvites.expiresAt, new Date()),
        ),
      );

    return { used: members!.value, invited: invites!.value };
  }

  async toDtoInTx(tx: Tx, row: SubscriptionRow): Promise<SubscriptionDto> {
    const plan = await this.plans.requireInTx(tx, row.planId);

    return {
      plan: toPlanDto(plan),
      status: row.status,
      active: isSubscriptionActive(row),
      trialEndsAt: row.trialEndsAt,
      currentPeriodEnd: row.currentPeriodEnd,
      cancelAtPeriodEnd: row.cancelAtPeriodEnd,
      compedUntil: row.compedUntil,
      hasBillingAccount: row.stripeCustomerId !== null,
      period: usagePeriod(),
      usage: await this.usageInTx(tx, row),
      seats: { ...(await this.seatsInTx(tx, row.companyId)), limit: plan.limits.seats },
    };
  }

  private async ensureCustomer(
    row: SubscriptionRow,
    companyName: string,
    email: string | null,
  ): Promise<string> {
    if (row.stripeCustomerId) {
      return row.stripeCustomerId;
    }

    const customerId = await this.stripe.createCustomer(
      { name: companyName, email, metadata: { companyId: row.companyId } },
      `nechtr-customer-${row.companyId}`,
    );

    await this.db.tenant((tx) =>
      tx
        .update(companySubscriptions)
        .set({ stripeCustomerId: customerId, updatedAt: new Date() })
        .where(eq(companySubscriptions.companyId, row.companyId)),
    );

    return customerId;
  }
}

function snapshot(row: SubscriptionRow): Record<string, unknown> {
  return {
    planId: row.planId,
    status: row.status,
    trialEndsAt: row.trialEndsAt,
    currentPeriodEnd: row.currentPeriodEnd,
    cancelAtPeriodEnd: row.cancelAtPeriodEnd,
    compedUntil: row.compedUntil,
  };
}

/** 402: the company's trial or subscription has ended. */
export function subscriptionInactive(): AppError {
  return new AppError(
    HttpStatus.PAYMENT_REQUIRED,
    'subscription_inactive',
    'Your Nechtr trial or subscription has ended. Choose a plan to keep creating renders and videos and inviting people.',
  );
}
