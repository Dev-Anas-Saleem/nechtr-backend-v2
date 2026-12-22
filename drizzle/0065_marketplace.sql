CREATE TABLE "marketplace_cart_lines" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"cart_id" uuid NOT NULL,
	"supplier_item_id" uuid NOT NULL,
	"quantity" integer NOT NULL,
	"unit_price_cents" integer NOT NULL,
	"currency" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "marketplace_cart_lines_item_key" UNIQUE("cart_id","supplier_item_id"),
	CONSTRAINT "marketplace_cart_lines_numbers_check" CHECK ("marketplace_cart_lines"."quantity" > 0 AND "marketplace_cart_lines"."unit_price_cents" >= 0)
);
--> statement-breakpoint
CREATE TABLE "marketplace_carts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "marketplace_carts_company_id_key" UNIQUE("company_id","id"),
	CONSTRAINT "marketplace_carts_user_key" UNIQUE("company_id","user_id")
);
--> statement-breakpoint
ALTER TABLE "purchase_orders" ALTER COLUMN "project_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "supplier_items" ADD COLUMN "stock_status" text DEFAULT 'unknown' NOT NULL;--> statement-breakpoint
ALTER TABLE "supplier_items" ADD COLUMN "lead_time_days" integer;--> statement-breakpoint
ALTER TABLE "supplier_items" ADD COLUMN "min_quantity" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "supplier_items" ADD COLUMN "order_multiple" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "suppliers" ADD COLUMN "description" text;--> statement-breakpoint
ALTER TABLE "suppliers" ADD COLUMN "min_order_cents" integer;--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD COLUMN "checkout_id" uuid;--> statement-breakpoint
ALTER TABLE "marketplace_cart_lines" ADD CONSTRAINT "marketplace_cart_lines_supplier_item_id_supplier_items_id_fk" FOREIGN KEY ("supplier_item_id") REFERENCES "public"."supplier_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "marketplace_cart_lines" ADD CONSTRAINT "marketplace_cart_lines_cart_fk" FOREIGN KEY ("company_id","cart_id") REFERENCES "public"."marketplace_carts"("company_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "marketplace_carts" ADD CONSTRAINT "marketplace_carts_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "marketplace_carts" ADD CONSTRAINT "marketplace_carts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "marketplace_cart_lines_cart_idx" ON "marketplace_cart_lines" USING btree ("cart_id","created_at");--> statement-breakpoint
CREATE INDEX "supplier_items_fixture_idx" ON "supplier_items" USING btree ("fixture_id");--> statement-breakpoint
CREATE INDEX "supplier_items_accessory_idx" ON "supplier_items" USING btree ("accessory_id");--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_checkout_key" UNIQUE("company_id","checkout_id","supplier_id");--> statement-breakpoint
ALTER TABLE "supplier_items" ADD CONSTRAINT "supplier_items_stock_check" CHECK ("supplier_items"."stock_status" IN ('in_stock', 'low_stock', 'backorder', 'special_order', 'unknown'));--> statement-breakpoint
ALTER TABLE "supplier_items" ADD CONSTRAINT "supplier_items_quantities_check" CHECK ("supplier_items"."min_quantity" >= 1 AND "supplier_items"."order_multiple" >= 1
        AND ("supplier_items"."lead_time_days" IS NULL OR "supplier_items"."lead_time_days" BETWEEN 0 AND 730));--> statement-breakpoint
ALTER TABLE "suppliers" ADD CONSTRAINT "suppliers_min_order_check" CHECK ("suppliers"."min_order_cents" IS NULL OR "suppliers"."min_order_cents" >= 0);