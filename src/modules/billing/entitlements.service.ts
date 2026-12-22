import { HttpStatus, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';

import { AppError } from '../../common/errors/app-error.js';
import type { Tx } from '../../database/database.service.js';
import { usageCounters, type UsageMetric } from '../../database/schema/index.js';
import { isSubscriptionActive, limitFor, usagePeriod } from './entitlements.js';
import { PlansService } from './plans.service.js';
import { subscriptionInactive, SubscriptionsService } from './subscriptions.service.js';

/**
 * What the company's plan allows. Other modules call `consumeInTx` in the transaction that
 * requests metered work (a render, a video): it refuses with 402 when the subscription has ended
 * or the month's limit is reached, and otherwise counts one. If the request rolls back, so does
 * the count. `requireSeatInTx` does the same for inviting and joining.
 */
@Injectable()
export class EntitlementsService {
  constructor(
    private readonly subscriptions: SubscriptionsService,
    private readonly plans: PlansService,
  ) {}

  /**
   * Refuses with 402 when the plan has no seat left. An invite needs one next to the members and
   * the other open invites, and a live subscription; whoever joins only needs one next to the
   * members, because their invite held it. Lock the company row first, so two requests can't
   * take the last seat.
   */
  async requireSeatInTx(tx: Tx, use: 'invite' | 'join'): Promise<void> {
    const subscription = await this.subscriptions.ensureInTx(tx);

    if (use === 'invite' && !isSubscriptionActive(subscription)) {
      throw subscriptionInactive();
    }

    const plan = await this.plans.requireInTx(tx, subscription.planId);
    const limit = plan.limits.seats;
    const { used, invited } = await this.subscriptions.seatsInTx(tx, subscription.companyId);

    if (limit === null || used + (use === 'invite' ? invited : 0) < limit) {
      return;
    }

    throw new AppError(
      HttpStatus.PAYMENT_REQUIRED,
      'plan_limit_reached',
      use === 'invite'
        ? `Your ${plan.name} plan includes ${limit} seats, and they are taken by members and open invites. Upgrade, remove a member or cancel an invite.`
        : 'This company has no free seat on its plan right now. Ask whoever invited you to make room.',
      { metric: 'seat', limit, used, invited },
    );
  }

  async consumeInTx(tx: Tx, metric: UsageMetric): Promise<void> {
    const subscription = await this.subscriptions.ensureInTx(tx);

    if (!isSubscriptionActive(subscription)) {
      throw subscriptionInactive();
    }

    const plan = await this.plans.requireInTx(tx, subscription.planId);
    const period = usagePeriod();
    const [counter] = await tx
      .insert(usageCounters)
      .values({ companyId: subscription.companyId, metric, period, count: 1 })
      .onConflictDoUpdate({
        target: [usageCounters.companyId, usageCounters.metric, usageCounters.period],
        set: { count: sql`${usageCounters.count} + 1`, updatedAt: new Date() },
      })
      .returning();
    const limit = limitFor(plan.limits, metric);

    if (limit !== null && counter!.count > limit) {
      throw new AppError(
        HttpStatus.PAYMENT_REQUIRED,
        'plan_limit_reached',
        `Your ${plan.name} plan includes ${limit} ${metric === 'render' ? 'renders' : 'videos'} a month, and they are used up. Upgrade to make more this month.`,
        { metric, limit, period },
      );
    }
  }
}
