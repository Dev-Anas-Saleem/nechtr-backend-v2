CREATE TABLE "customers" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"name" text NOT NULL,
	"email" text,
	"phone" text,
	"preferred_channel" text,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "customers_company_id_key" UNIQUE("company_id","id"),
	CONSTRAINT "customers_preferred_channel_check" CHECK ("customers"."preferred_channel" IS NULL OR "customers"."preferred_channel" IN ('email', 'sms', 'phone'))
);
--> statement-breakpoint
CREATE TABLE "properties" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"customer_id" uuid NOT NULL,
	"label" text,
	"address_line1" text,
	"address_line2" text,
	"city" text,
	"region" text,
	"postal_code" text,
	"country" text DEFAULT 'US' NOT NULL,
	"latitude" double precision,
	"longitude" double precision,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "properties_company_id_key" UNIQUE("company_id","id"),
	CONSTRAINT "properties_country_check" CHECK ("properties"."country" ~ '^[A-Z]{2}$'),
	CONSTRAINT "properties_coordinates_check" CHECK (("properties"."latitude" IS NULL) = ("properties"."longitude" IS NULL)
        AND ("properties"."latitude" IS NULL OR "properties"."latitude" BETWEEN -90 AND 90)
        AND ("properties"."longitude" IS NULL OR "properties"."longitude" BETWEEN -180 AND 180))
);
--> statement-breakpoint
ALTER TABLE "company_memberships" DROP CONSTRAINT "company_memberships_role_check";--> statement-breakpoint
ALTER TABLE "projects" DROP CONSTRAINT "projects_coordinates_check";--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "property_id" uuid;--> statement-breakpoint
ALTER TABLE "customers" ADD CONSTRAINT "customers_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "properties" ADD CONSTRAINT "properties_customer_fk" FOREIGN KEY ("company_id","customer_id") REFERENCES "public"."customers"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "customers_company_name_idx" ON "customers" USING btree ("company_id","name") WHERE "customers"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX "properties_customer_idx" ON "properties" USING btree ("customer_id","created_at") WHERE "properties"."deleted_at" IS NULL;--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_property_fk" FOREIGN KEY ("company_id","property_id") REFERENCES "public"."properties"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "projects_property_idx" ON "projects" USING btree ("property_id") WHERE "projects"."deleted_at" IS NULL;--> statement-breakpoint
-- Move each project's inline client fields onto a new customer and property. Projects with no
-- client details and no location stay without a property. Ids made here are random (v4) UUIDs;
-- new rows get time-ordered v7 ids from the API.
DO $$
DECLARE
  p record;
  new_customer uuid;
  new_property uuid;
BEGIN
  FOR p IN
    SELECT * FROM projects
    WHERE client_name IS NOT NULL OR client_email IS NOT NULL OR client_phone IS NOT NULL
      OR address IS NOT NULL OR latitude IS NOT NULL
  LOOP
    new_customer := gen_random_uuid();
    new_property := gen_random_uuid();

    INSERT INTO customers (id, company_id, name, email, phone, created_at, created_by, updated_at, updated_by, deleted_at)
    VALUES (new_customer, p.company_id, COALESCE(NULLIF(btrim(p.client_name), ''), p.name), p.client_email,
      p.client_phone, p.created_at, p.created_by, p.updated_at, p.updated_by, p.deleted_at);

    INSERT INTO properties (id, company_id, customer_id, address_line1, latitude, longitude, created_at, created_by, updated_at, updated_by, deleted_at)
    VALUES (new_property, p.company_id, new_customer, p.address, p.latitude, p.longitude, p.created_at,
      p.created_by, p.updated_at, p.updated_by, p.deleted_at);

    UPDATE projects SET property_id = new_property WHERE id = p.id;
  END LOOP;
END $$;
--> statement-breakpoint
ALTER TABLE "projects" DROP COLUMN "client_name";--> statement-breakpoint
ALTER TABLE "projects" DROP COLUMN "client_email";--> statement-breakpoint
ALTER TABLE "projects" DROP COLUMN "client_phone";--> statement-breakpoint
ALTER TABLE "projects" DROP COLUMN "address";--> statement-breakpoint
ALTER TABLE "projects" DROP COLUMN "latitude";--> statement-breakpoint
ALTER TABLE "projects" DROP COLUMN "longitude";--> statement-breakpoint
ALTER TABLE "company_memberships" ADD CONSTRAINT "company_memberships_role_check" CHECK ("company_memberships"."role" IN ('owner', 'admin', 'designer', 'sales', 'viewer', 'installer'));