import { sql } from 'drizzle-orm';
import {
  check,
  doublePrecision,
  foreignKey,
  index,
  pgTable,
  text,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';

import { businessColumns, timestamptz } from './columns.js';
import { companies } from './companies.js';

export const CONTACT_CHANNELS = ['email', 'sms', 'phone'] as const;
export type ContactChannel = (typeof CONTACT_CHANNELS)[number];

/**
 * A contractor's client: usually a homeowner. Homeowners never sign in to Nechtr; everything sent
 * to them goes by email or text, so the contact details live here.
 */
export const customers = pgTable(
  'customers',
  {
    id: uuid('id').primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    name: text('name').notNull(),
    email: text('email'),
    phone: text('phone'),
    /** How the client likes to be reached. Null means no preference. */
    preferredChannel: text('preferred_channel').$type<ContactChannel>(),
    notes: text('notes'),
    ...businessColumns(),
    deletedAt: timestamptz('deleted_at'),
  },
  (t) => [
    // Target of the composite foreign keys that keep child rows in the customer's company.
    unique('customers_company_id_key').on(t.companyId, t.id),
    index('customers_company_name_idx')
      .on(t.companyId, t.name)
      .where(sql`${t.deletedAt} IS NULL`),
    check(
      'customers_preferred_channel_check',
      sql`${t.preferredChannel} IS NULL OR ${t.preferredChannel} IN ('email', 'sms', 'phone')`,
    ),
  ],
);

/**
 * A place a customer owns where lighting is designed and installed. One property has many
 * projects over the years (first install, backyard add-on, service), so the address lives here
 * and projects point at it.
 */
export const properties = pgTable(
  'properties',
  {
    id: uuid('id').primaryKey(),
    companyId: uuid('company_id').notNull(),
    customerId: uuid('customer_id').notNull(),
    /** A short name the contractor uses, e.g. "Home" or "Lake house". */
    label: text('label'),
    addressLine1: text('address_line1'),
    addressLine2: text('address_line2'),
    city: text('city'),
    region: text('region'),
    postalCode: text('postal_code'),
    /** ISO 3166-1 alpha-2. */
    country: text('country').notNull().default('US'),
    latitude: doublePrecision('latitude'),
    longitude: doublePrecision('longitude'),
    /** Lot notes: gate code, dogs, sprinkler heads, where the outlets are. */
    notes: text('notes'),
    ...businessColumns(),
    deletedAt: timestamptz('deleted_at'),
  },
  (t) => [
    // Composite key: a property can only belong to a customer of its own company.
    foreignKey({
      name: 'properties_customer_fk',
      columns: [t.companyId, t.customerId],
      foreignColumns: [customers.companyId, customers.id],
    }),
    unique('properties_company_id_key').on(t.companyId, t.id),
    index('properties_customer_idx')
      .on(t.customerId, t.createdAt)
      .where(sql`${t.deletedAt} IS NULL`),
    check('properties_country_check', sql`${t.country} ~ '^[A-Z]{2}$'`),
    check(
      'properties_coordinates_check',
      sql`(${t.latitude} IS NULL) = (${t.longitude} IS NULL)
        AND (${t.latitude} IS NULL OR ${t.latitude} BETWEEN -90 AND 90)
        AND (${t.longitude} IS NULL OR ${t.longitude} BETWEEN -180 AND 180)`,
    ),
  ],
);
