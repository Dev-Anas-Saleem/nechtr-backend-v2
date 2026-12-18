CREATE TABLE "company_suppliers" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"supplier_id" uuid NOT NULL,
	"account_number" text,
	"discount_pct" double precision DEFAULT 0 NOT NULL,
	"preferred" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "company_suppliers_supplier_key" UNIQUE("company_id","supplier_id"),
	CONSTRAINT "company_suppliers_discount_check" CHECK ("company_suppliers"."discount_pct" >= 0 AND "company_suppliers"."discount_pct" <= 100)
);
--> statement-breakpoint
CREATE TABLE "supplier_items" (
	"id" uuid PRIMARY KEY NOT NULL,
	"supplier_id" uuid NOT NULL,
	"fixture_id" uuid,
	"accessory_id" uuid,
	"sku" text NOT NULL,
	"unit_price_cents" integer NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "supplier_items_item_check" CHECK (("supplier_items"."fixture_id" IS NULL) <> ("supplier_items"."accessory_id" IS NULL)),
	CONSTRAINT "supplier_items_price_check" CHECK ("supplier_items"."unit_price_cents" >= 0)
);
--> statement-breakpoint
CREATE TABLE "suppliers" (
	"id" uuid PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"website" text,
	"order_email" text,
	"phone" text,
	"currency" text DEFAULT 'USD' NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "suppliers_name_key" UNIQUE("name"),
	CONSTRAINT "suppliers_currency_check" CHECK ("suppliers"."currency" ~ '^[A-Z]{3}$')
);
--> statement-breakpoint
ALTER TABLE "company_suppliers" ADD CONSTRAINT "company_suppliers_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "company_suppliers" ADD CONSTRAINT "company_suppliers_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_items" ADD CONSTRAINT "supplier_items_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_items" ADD CONSTRAINT "supplier_items_fixture_id_fixtures_id_fk" FOREIGN KEY ("fixture_id") REFERENCES "public"."fixtures"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_items" ADD CONSTRAINT "supplier_items_accessory_id_accessories_id_fk" FOREIGN KEY ("accessory_id") REFERENCES "public"."accessories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "company_suppliers_preferred_key" ON "company_suppliers" USING btree ("company_id") WHERE "company_suppliers"."preferred";--> statement-breakpoint
CREATE UNIQUE INDEX "supplier_items_fixture_key" ON "supplier_items" USING btree ("supplier_id","fixture_id") WHERE "supplier_items"."fixture_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "supplier_items_accessory_key" ON "supplier_items" USING btree ("supplier_id","accessory_id") WHERE "supplier_items"."accessory_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "supplier_items_supplier_idx" ON "supplier_items" USING btree ("supplier_id");