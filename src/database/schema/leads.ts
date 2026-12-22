import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  foreignKey,
  index,
  jsonb,
  pgTable,
  text,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import { businessColumns, timestamptz } from './columns.js';
import { companies, companyMemberships } from './companies.js';
import { customers, properties, type ContactChannel } from './customers.js';
import { projects } from './projects.js';

export const LEAD_SOURCE_KINDS = [
  'website_form',
  'referral',
  'phone',
  'social',
  'event',
  'nechtr',
  'other',
] as const;
export type LeadSourceKind = (typeof LEAD_SOURCE_KINDS)[number];

export const LEAD_FORM_THEMES = ['light', 'dark'] as const;
export type LeadFormTheme = (typeof LEAD_FORM_THEMES)[number];

/** How the ready-made website form looks and what it asks. A missing field uses the default. */
export interface LeadFormSettings {
  heading?: string;
  intro?: string | null;
  /** The question above the message box. */
  messageLabel?: string;
  buttonLabel?: string;
  successMessage?: string;
  /** `#RRGGBB`, the button color. */
  accentColor?: string;
  theme?: LeadFormTheme;
  askAddress?: boolean;
}

/**
 * Where leads come from: "Website form", "Parade of Homes 2027", "Referral". A source with a form
 * key takes leads from a public form on the contractor's website without sign-in.
 */
export const leadSources = pgTable(
  'lead_sources',
  {
    id: uuid('id').primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    name: text('name').notNull(),
    kind: text('kind').$type<LeadSourceKind>().notNull(),
    /**
     * The public key in the form's address. Random, unique across companies, and rotated when a
     * form is abused. Null when the source has no public form.
     */
    formKey: text('form_key'),
    /** Where a browser goes after the form is sent. Null shows a plain thank-you page. */
    thankYouUrl: text('thank_you_url'),
    formSettings: jsonb('form_settings').$type<LeadFormSettings>().notNull().default({}),
    /** Who gets new leads from this source (and the notification). */
    defaultOwnerId: uuid('default_owner_id'),
    active: boolean('active').notNull().default(true),
    ...businessColumns(),
  },
  (t) => [
    unique('lead_sources_company_id_key').on(t.companyId, t.id),
    uniqueIndex('lead_sources_form_key').on(t.formKey),
    foreignKey({
      name: 'lead_sources_owner_fk',
      columns: [t.companyId, t.defaultOwnerId],
      foreignColumns: [companyMemberships.companyId, companyMemberships.userId],
    }),
    check(
      'lead_sources_kind_check',
      sql`${t.kind} IN ('website_form', 'referral', 'phone', 'social', 'event', 'nechtr', 'other')`,
    ),
    check(
      'lead_sources_thank_you_url_check',
      sql`${t.thankYouUrl} IS NULL OR ${t.thankYouUrl} ~ '^https://'`,
    ),
  ],
);

export const LEAD_STATUSES = ['new', 'contacted', 'booked', 'converted', 'lost'] as const;
export type LeadStatus = (typeof LEAD_STATUSES)[number];

/**
 * Someone who might buy, before they are a client: a name, a way to reach them, where the yard
 * is and what they asked for. Converting a lead makes the customer, property and project.
 */
export const leads = pgTable(
  'leads',
  {
    id: uuid('id').primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    sourceId: uuid('source_id'),
    status: text('status').$type<LeadStatus>().notNull().default('new'),
    statusChangedAt: timestamptz('status_changed_at').notNull().defaultNow(),
    name: text('name').notNull(),
    email: text('email'),
    phone: text('phone'),
    preferredChannel: text('preferred_channel').$type<ContactChannel>(),
    addressLine1: text('address_line1'),
    addressLine2: text('address_line2'),
    city: text('city'),
    region: text('region'),
    postalCode: text('postal_code'),
    /** ISO 3166-1 alpha-2. */
    country: text('country').notNull().default('US'),
    /** What the person asked for, in their words (the form's message box). */
    message: text('message'),
    /** The web page the form was on, with its ad campaign tags. */
    pageUrl: text('page_url'),
    /** The contractor's own notes. */
    notes: text('notes'),
    /** The team member working the lead. */
    ownerId: uuid('owner_id'),
    lostReason: text('lost_reason'),
    /** Set when converted: what the lead became. */
    customerId: uuid('customer_id'),
    propertyId: uuid('property_id'),
    projectId: uuid('project_id'),
    convertedAt: timestamptz('converted_at'),
    ...businessColumns(),
    deletedAt: timestamptz('deleted_at'),
  },
  (t) => [
    unique('leads_company_id_key').on(t.companyId, t.id),
    foreignKey({
      name: 'leads_source_fk',
      columns: [t.companyId, t.sourceId],
      foreignColumns: [leadSources.companyId, leadSources.id],
    }),
    foreignKey({
      name: 'leads_owner_fk',
      columns: [t.companyId, t.ownerId],
      foreignColumns: [companyMemberships.companyId, companyMemberships.userId],
    }),
    foreignKey({
      name: 'leads_customer_fk',
      columns: [t.companyId, t.customerId],
      foreignColumns: [customers.companyId, customers.id],
    }),
    foreignKey({
      name: 'leads_property_fk',
      columns: [t.companyId, t.propertyId],
      foreignColumns: [properties.companyId, properties.id],
    }),
    foreignKey({
      name: 'leads_project_fk',
      columns: [t.companyId, t.projectId],
      foreignColumns: [projects.companyId, projects.id],
    }),
    index('leads_company_status_idx')
      .on(t.companyId, t.status, t.createdAt)
      .where(sql`${t.deletedAt} IS NULL`),
    index('leads_company_created_idx')
      .on(t.companyId, t.createdAt)
      .where(sql`${t.deletedAt} IS NULL`),
    check(
      'leads_status_check',
      sql`${t.status} IN ('new', 'contacted', 'booked', 'converted', 'lost')`,
    ),
    check(
      'leads_preferred_channel_check',
      sql`${t.preferredChannel} IS NULL OR ${t.preferredChannel} IN ('email', 'sms', 'phone')`,
    ),
    check('leads_country_check', sql`${t.country} ~ '^[A-Z]{2}$'`),
    check(
      'leads_converted_check',
      sql`(${t.status} = 'converted') = (${t.convertedAt} IS NOT NULL AND ${t.customerId} IS NOT NULL)`,
    ),
  ],
);
