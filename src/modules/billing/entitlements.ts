import type { PlanLimits, SubscriptionStatus, UsageMetric } from '../../database/schema/index.js';

/** The calendar month usage is counted in, `YYYY-MM` in UTC. */
export function usagePeriod(at = new Date()): string {
  return at.toISOString().slice(0, 7);
}

export interface SubscriptionState {
  status: SubscriptionStatus;
  trialEndsAt: Date | null;
  compedUntil: Date | null;
}

/**
 * Whether a company may request AI work now. A failed payment (past_due) keeps working while
 * Stripe retries; a trial or comp past its end date, a cancelled or never-paid subscription
 * does not.
 */
export function isSubscriptionActive(state: SubscriptionState, now = new Date()): boolean {
  switch (state.status) {
    case 'active':
    case 'past_due':
      return true;
    case 'trialing':
      return !state.trialEndsAt || state.trialEndsAt.getTime() > now.getTime();
    case 'comped':
      return !state.compedUntil || state.compedUntil.getTime() > now.getTime();
    default:
      return false;
  }
}

export function limitFor(limits: PlanLimits, metric: UsageMetric): number | null {
  return metric === 'render' ? limits.rendersPerMonth : limits.videosPerMonth;
}

/** Stripe's subscription status in Nechtr's words. */
export function fromStripeStatus(status: string): SubscriptionStatus {
  switch (status) {
    case 'trialing':
    case 'active':
    case 'past_due':
    case 'unpaid':
    case 'incomplete':
      return status;
    default:
      // canceled, incomplete_expired, paused
      return 'canceled';
  }
}
