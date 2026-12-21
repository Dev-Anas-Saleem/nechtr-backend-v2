CREATE TABLE "purchase_order_lines" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"item_type" text NOT NULL,
	"fixture_id" uuid,
	"accessory_id" uuid,
	"description" text NOT NULL,
	"sku" text,
	"quantity" integer NOT NULL,
	"unit" text DEFAULT 'each' NOT NULL,
	"unit_price_cents" integer,
	"total_cents" integer,
	"received_quantity" integer DEFAULT 0 NOT NULL,
	"bom_line_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "purchase_order_lines_item_type_check" CHECK ("purchase_order_lines"."item_type" IN ('fixture', 'accessory', 'custom')),
	CONSTRAINT "purchase_order_lines_item_check" CHECK (("purchase_order_lines"."item_type" = 'fixture' AND "purchase_order_lines"."fixture_id" IS NOT NULL AND "purchase_order_lines"."accessory_id" IS NULL)
        OR ("purchase_order_lines"."item_type" = 'accessory' AND "purchase_order_lines"."accessory_id" IS NOT NULL AND "purchase_order_lines"."fixture_id" IS NULL)
        OR ("purchase_order_lines"."item_type" = 'custom' AND "purchase_order_lines"."fixture_id" IS NULL AND "purchase_order_lines"."accessory_id" IS NULL)),
	CONSTRAINT "purchase_order_lines_quantity_check" CHECK ("purchase_order_lines"."quantity" > 0 AND "purchase_order_lines"."received_quantity" BETWEEN 0 AND "purchase_order_lines"."quantity"
        AND ("purchase_order_lines"."unit_price_cents" IS NULL OR "purchase_order_lines"."unit_price_cents" >= 0)
        AND ("purchase_order_lines"."total_cents" IS NULL OR "purchase_order_lines"."total_cents" >= 0))
);
--> statement-breakpoint
CREATE TABLE "purchase_orders" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"supplier_id" uuid NOT NULL,
	"proposal_id" uuid,
	"bom_id" uuid,
	"number" integer NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"currency" text NOT NULL,
	"discount_pct" double precision DEFAULT 0 NOT NULL,
	"account_number" text,
	"ship_to" text,
	"needed_by" date,
	"notes" text,
	"subtotal_cents" integer DEFAULT 0 NOT NULL,
	"sent_at" timestamp with time zone,
	"sent_by" uuid,
	"sent_to" text,
	"confirmed_at" timestamp with time zone,
	"supplier_reference" text,
	"expected_on" date,
	"delivered_at" timestamp with time zone,
	"cancelled_at" timestamp with time zone,
	"cancel_reason" text,
	"document_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "purchase_orders_company_id_key" UNIQUE("company_id","id"),
	CONSTRAINT "purchase_orders_number_key" UNIQUE("company_id","number"),
	CONSTRAINT "purchase_orders_status_check" CHECK ("purchase_orders"."status" IN ('draft', 'sent', 'confirmed', 'delivered', 'cancelled')),
	CONSTRAINT "purchase_orders_amounts_check" CHECK ("purchase_orders"."subtotal_cents" >= 0 AND "purchase_orders"."discount_pct" BETWEEN 0 AND 100),
	CONSTRAINT "purchase_orders_sent_check" CHECK ("purchase_orders"."status" IN ('draft', 'cancelled') OR "purchase_orders"."sent_at" IS NOT NULL)
);
--> statement-breakpoint
ALTER TABLE "documents" DROP CONSTRAINT "documents_kind_check";--> statement-breakpoint
ALTER TABLE "company_settings" ADD COLUMN "orders_require_deposit" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "purchase_order_lines" ADD CONSTRAINT "purchase_order_lines_fixture_id_fixtures_id_fk" FOREIGN KEY ("fixture_id") REFERENCES "public"."fixtures"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_order_lines" ADD CONSTRAINT "purchase_order_lines_accessory_id_accessories_id_fk" FOREIGN KEY ("accessory_id") REFERENCES "public"."accessories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_order_lines" ADD CONSTRAINT "purchase_order_lines_order_fk" FOREIGN KEY ("company_id","order_id") REFERENCES "public"."purchase_orders"("company_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_project_fk" FOREIGN KEY ("company_id","project_id") REFERENCES "public"."projects"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_proposal_fk" FOREIGN KEY ("company_id","proposal_id") REFERENCES "public"."proposals"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_document_fk" FOREIGN KEY ("company_id","document_id") REFERENCES "public"."documents"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "purchase_order_lines_order_idx" ON "purchase_order_lines" USING btree ("order_id","position");--> statement-breakpoint
CREATE INDEX "purchase_orders_project_idx" ON "purchase_orders" USING btree ("project_id","created_at");--> statement-breakpoint
CREATE INDEX "purchase_orders_company_status_idx" ON "purchase_orders" USING btree ("company_id","status","created_at");--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_kind_check" CHECK ("documents"."kind" IN ('project_summary', 'proposal', 'signed_proposal', 'lighting_plan', 'invoice', 'purchase_order'));