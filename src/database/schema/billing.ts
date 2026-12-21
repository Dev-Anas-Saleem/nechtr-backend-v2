import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import { businessColumns, timestamptz } from './columns.js';
import { companies } from './companies.js';

/** What a plan allows each month. Null means no limit. */
export interface PlanLimits {
  /** Active team members. */
  seats: number | null;
  /** Night renders requested per calendar month (UTC). */
  rendersPerMonth: number | null;
  /** Design videos requested per calendar month (UTC). */
  videosPerMonth: number | null;
}

/**
 * A Nechtr subscription plan (what contractors pay Nechtr). Platform data, not a company's:
 * staff edit plans in the admin app, every company reads them. The price itself lives in Stripe
 * (`stripe_price_id`); `monthly_price_cents` is what the app shows.
 */
export const plans = pgTable(
  'plans',
  {
    id: uuid('id').primaryKey(),
    /** Stable key, e.g. `starter`, `pro`. */
    code: text('code').notNull(),
    name: text('name').notNull(),
    description: text('description'),
    monthlyPriceCents: integer('monthly_price_cents').notNull(),
    currency: text('currency').notNull().default('USD'),
    /** The recurring Stripe Price to subscribe to. Null until staff connect it. */
    stripePriceId: text('stripe_price_id'),
    limits: jsonb('limits').$type<PlanLimits>().notNull(),
    /** Shown to companies and can be chosen. Retired plans keep their subscribers. */
    active: boolean('active').notNull().default(true),
    position: integer('position').notNull().default(0),
    ...businessColumns(),
  },
  (t) => [
    uniqueIndex('plans_code_key').on(t.code),
    uniqueIndex('plans_stripe_price_key').on(t.stripePriceId),
    check('plans_code_check', sql`${t.code} ~ '^[a-z][a-z0-9_]{1,39}$'`),
    check('plans_price_check', sql`${t.monthlyPriceCents} >= 0`),
  ],
);

/**
 * - trialing: free trial; ends at `trial_ends_at` unless the company subscribes
 * - active: paying
 * - past_due: a payment failed and Stripe is retrying; everything keeps working meanwhile
 * - canceled: ended (or the trial ran out); AI work stops, data stays
 * - unpaid / incomplete: Stripe gave up on, or never got, the first payment
 * - comped: given free by Nechtr staff (partners, pilots), no Stripe subscription
 */
export const SUBSCRIPTION_STATUSES = [
  'trialing',
  'active',
  'past_due',
  'canceled',
  'unpaid',
  'incomplete',
  'comped',
] as const;
export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number];

/**
 * A company's Nechtr subscription: one row per company, started as a trial the first time the
 * company's billing is looked at. Stripe is the source of truth for paid subscriptions; webhooks
 * copy its state here (`stripe_synced_at` keeps an older event from undoing a newer one).
 */
export const companySubscriptions = pgTable(
  'company_subscriptions',
  {
    companyId: uuid('company_id')
      .primaryKey()
      .references(() => companies.id),
    planId: uuid('plan_id')
      .notNull()
      .references(() => plans.id),
    status: text('status').$type<SubscriptionStatus>().notNull(),
    trialEndsAt: timestamptz('trial_ends_at'),
    stripeCustomerId: text('stripe_customer_id'),
    stripeSubscriptionId: text('stripe_subscription_id'),
    currentPeriodEnd: timestamptz('current_period_end'),
    cancelAtPeriodEnd: boolean('cancel_at_period_end').notNull().default(false),
    canceledAt: timestamptz('canceled_at'),
    /** For comped plans: until when (null = until staff change it). */
    compedUntil: timestamptz('comped_until'),
    /** When Stripe created the event last applied, to ignore events that arrive late. */
    stripeSyncedAt: timestamptz('stripe_synced_at'),
    ...businessColumns(),
  },
  (t) => [
    uniqueIndex('company_subscriptions_customer_key').on(t.stripeCustomerId),
    uniqueIndex('company_subscriptions_subscription_key').on(t.stripeSubscriptionId),
    check(
      'company_subscriptions_status_check',
      sql`${t.status} IN ('trialing', 'active', 'past_due', 'canceled', 'unpaid', 'incomplete', 'comped')`,
    ),
  ],
);

/** What is metered against a plan's limits. */
export const USAGE_METRICS = ['render', 'video'] as const;
export type UsageMetric = (typeof USAGE_METRICS)[number];

/**
 * How much of each metered thing a company used in a month (`YYYY-MM`, UTC). Counted up in the
 * same transaction as the render or video request, so the count and the limit check can't race.
 */
export const usageCounters = pgTable(
  'usage_counters',
  {
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    metric: text('metric').$type<UsageMetric>().notNull(),
    period: text('period').notNull(),
    count: integer('count').notNull().default(0),
    updatedAt: timestamptz('updated_at').notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.companyId, t.metric, t.period] }),
    check('usage_counters_metric_check', sql`${t.metric} IN ('render', 'video')`),
    check('usage_counters_period_check', sql`${t.period} ~ '^[0-9]{4}-[0-9]{2}$'`),
  ],
);

/**
 * Every Stripe webhook event that concerns a company, kept as received. The event id is the
 * primary key, so a redelivered event is stored and processed once.
 */
export const stripeEvents = pgTable(
  'stripe_events',
  {
    id: text('id').primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    type: text('type').notNull(),
    /** The connected account the event happened on (Connect events), else null. */
    account: text('account'),
    livemode: boolean('livemode').notNull(),
    /** When Stripe created the event. */
    stripeCreatedAt: timestamptz('stripe_created_at').notNull(),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
    jobId: uuid('job_id'),
    receivedAt: timestamptz('received_at').notNull().defaultNow(),
    processedAt: timestamptz('processed_at'),
  },
  (t) => [index('stripe_events_company_idx').on(t.companyId, t.receivedAt)],
);
