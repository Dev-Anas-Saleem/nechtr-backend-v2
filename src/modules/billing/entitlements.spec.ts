import { fromStripeStatus, isSubscriptionActive, limitFor, usagePeriod } from './entitlements.js';

const now = new Date('2026-12-20T12:00:00Z');
const later = new Date('2026-12-30T00:00:00Z');
const earlier = new Date('2026-12-01T00:00:00Z');

describe('subscription entitlements', () => {
  it('counts usage per UTC calendar month', () => {
    expect(usagePeriod(new Date('2026-12-31T23:59:59Z'))).toBe('2026-12');
    expect(usagePeriod(new Date('2027-01-01T00:00:00Z'))).toBe('2027-01');
  });

  it('keeps paying and retrying subscriptions working, and stops ended ones', () => {
    const state = (status: Parameters<typeof isSubscriptionActive>[0]['status']) => ({
      status,
      trialEndsAt: null,
      compedUntil: null,
    });

    expect(isSubscriptionActive(state('active'), now)).toBe(true);
    expect(isSubscriptionActive(state('past_due'), now)).toBe(true);
    expect(isSubscriptionActive(state('canceled'), now)).toBe(false);
    expect(isSubscriptionActive(state('unpaid'), now)).toBe(false);
    expect(isSubscriptionActive(state('incomplete'), now)).toBe(false);
  });

  it('ends trials and comps at their dates', () => {
    expect(
      isSubscriptionActive({ status: 'trialing', trialEndsAt: later, compedUntil: null }, now),
    ).toBe(true);
    expect(
      isSubscriptionActive({ status: 'trialing', trialEndsAt: earlier, compedUntil: null }, now),
    ).toBe(false);
    expect(
      isSubscriptionActive({ status: 'comped', trialEndsAt: null, compedUntil: null }, now),
    ).toBe(true);
    expect(
      isSubscriptionActive({ status: 'comped', trialEndsAt: null, compedUntil: earlier }, now),
    ).toBe(false);
  });

  it("maps Stripe's statuses", () => {
    expect(fromStripeStatus('active')).toBe('active');
    expect(fromStripeStatus('incomplete_expired')).toBe('canceled');
    expect(fromStripeStatus('paused')).toBe('canceled');
  });

  it('reads the limit for each metric', () => {
    const limits = { seats: 3, rendersPerMonth: 100, videosPerMonth: null };

    expect(limitFor(limits, 'render')).toBe(100);
    expect(limitFor(limits, 'video')).toBeNull();
  });
});
