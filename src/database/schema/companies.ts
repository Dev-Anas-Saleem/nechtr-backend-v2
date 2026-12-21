import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  text,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import { businessColumns, timestamptz } from './columns.js';
import { users } from './identity.js';

/** A contractor company: the tenant. Every business row hangs off one. */
export const companies = pgTable('companies', {
  id: uuid('id').primaryKey(),
  name: text('name').notNull(),
  settings: jsonb('settings').$type<Record<string, unknown>>().notNull().default({}),
  branding: jsonb('branding').$type<Record<string, unknown>>().notNull().default({}),
  ...businessColumns(),
  deletedAt: timestamptz('deleted_at'),
  /** Set by Nechtr staff: members can't use the company until it is reactivated. */
  suspendedAt: timestamptz('suspended_at'),
  suspendedReason: text('suspended_reason'),
});

export const companyMemberships = pgTable(
  'company_memberships',
  {
    id: uuid('id').primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    role: text('role').notNull(),
    status: text('status').notNull().default('active'),
    ...businessColumns(),
  },
  (t) => [
    uniqueIndex('company_memberships_company_user_key').on(t.companyId, t.userId),
    index('company_memberships_user_idx').on(t.userId),
    check(
      'company_memberships_role_check',
      sql`${t.role} IN ('owner', 'admin', 'designer', 'sales', 'viewer', 'installer')`,
    ),
    check('company_memberships_status_check', sql`${t.status} IN ('active', 'invited', 'removed')`),
  ],
);

/** One day's opening hours, `HH:MM` in the company's time zone. A missing day is closed. */
export interface BusinessHours {
  day: 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun';
  open: string;
  close: string;
}

/**
 * How a company prices and presents its work (feature 1): labor rate, markup, tax, deposit,
 * proposal and warranty terms, business hours, contact details and logo. One row per company,
 * created the first time the settings are saved; until then the defaults in the service apply.
 */
export const companySettings = pgTable(
  'company_settings',
  {
    companyId: uuid('company_id')
      .primaryKey()
      .references(() => companies.id),
    /** ISO 4217. Every money amount of the company is in this currency, in cents. */
    currency: text('currency').notNull().default('USD'),
    /** IANA time zone, for business hours and dates on documents. */
    timezone: text('timezone').notNull().default('America/Chicago'),
    laborRateCents: integer('labor_rate_cents').notNull().default(0),
    /** Added to material cost. 35 means cost × 1.35. */
    markupPercent: numeric('markup_percent', { precision: 6, scale: 2, mode: 'number' })
      .notNull()
      .default(0),
    taxRatePercent: numeric('tax_rate_percent', { precision: 6, scale: 3, mode: 'number' })
      .notNull()
      .default(0),
    /** Some states tax installation labor, most do not. */
    taxLabor: boolean('tax_labor').notNull().default(false),
    depositPercent: numeric('deposit_percent', { precision: 5, scale: 2, mode: 'number' })
      .notNull()
      .default(0),
    proposalValidDays: integer('proposal_valid_days').notNull().default(30),
    /**
     * Voltage-drop rules: the range a fixture must get when the catalog gives none, and the
     * share of a transformer's rating not to go above.
     */
    minFixtureVoltage: numeric('min_fixture_voltage', { precision: 4, scale: 2, mode: 'number' })
      .notNull()
      .default(10),
    maxFixtureVoltage: numeric('max_fixture_voltage', { precision: 4, scale: 2, mode: 'number' })
      .notNull()
      .default(15),
    transformerMaxLoadPercent: integer('transformer_max_load_percent').notNull().default(80),
    /** Supplier orders can only be sent once the signed proposal's deposit is paid. */
    ordersRequireDeposit: boolean('orders_require_deposit').notNull().default(true),
    proposalTerms: text('proposal_terms'),
    warrantyTerms: text('warranty_terms'),
    /** How to look after the lights, printed in the handover pack. */
    careGuide: text('care_guide'),
    /** The company's own workmanship warranty on installed lighting, in months. */
    laborWarrantyMonths: integer('labor_warranty_months').notNull().default(12),
    /** How many days ahead the office hears about due visits, renewals and ending warranties. */
    careReminderDays: integer('care_reminder_days').notNull().default(21),
    businessHours: jsonb('business_hours').$type<BusinessHours[]>().notNull().default([]),
    contactEmail: text('contact_email'),
    contactPhone: text('contact_phone'),
    website: text('website'),
    address: text('address'),
    /** Logo in object storage (PNG or JPEG), shown on documents and client pages. */
    logoStorageKey: text('logo_storage_key'),
    ...businessColumns(),
  },
  (t) => [
    check('company_settings_currency_check', sql`${t.currency} ~ '^[A-Z]{3}$'`),
    check(
      'company_settings_amounts_check',
      sql`${t.laborRateCents} >= 0 AND ${t.markupPercent} >= 0
        AND ${t.taxRatePercent} BETWEEN 0 AND 100 AND ${t.depositPercent} BETWEEN 0 AND 100
        AND ${t.proposalValidDays} BETWEEN 1 AND 365`,
    ),
    check(
      'company_settings_electrical_check',
      sql`${t.minFixtureVoltage} BETWEEN 1 AND 30 AND ${t.maxFixtureVoltage} BETWEEN 1 AND 30
        AND ${t.minFixtureVoltage} < ${t.maxFixtureVoltage}
        AND ${t.transformerMaxLoadPercent} BETWEEN 10 AND 100`,
    ),
  ],
);
