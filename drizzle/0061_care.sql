CREATE TABLE "care_reminders" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"target_id" uuid NOT NULL,
	"due_on" date NOT NULL,
	"job_id" uuid,
	"queued_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "care_reminders_key" UNIQUE("company_id","kind","target_id","due_on"),
	CONSTRAINT "care_reminders_kind_check" CHECK ("care_reminders"."kind" IN ('visit_due', 'warranty_ending', 'renewal_due', 'term_ended'))
);
--> statement-breakpoint
CREATE TABLE "installed_assets" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"project_id" uuid,
	"kind" text NOT NULL,
	"fixture_id" uuid,
	"accessory_id" uuid,
	"name" text NOT NULL,
	"label" text,
	"serial_number" text,
	"source_id" uuid,
	"status" text DEFAULT 'active' NOT NULL,
	"installed_on" date NOT NULL,
	"product_warranty_months" integer,
	"product_warranty_ends_on" date,
	"labor_warranty_ends_on" date,
	"settings" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"replaced_by_id" uuid,
	"ended_on" date,
	"end_reason" text,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "installed_assets_company_id_key" UNIQUE("company_id","id"),
	CONSTRAINT "installed_assets_kind_check" CHECK ("installed_assets"."kind" IN ('fixture', 'transformer', 'controller', 'other')),
	CONSTRAINT "installed_assets_status_check" CHECK ("installed_assets"."status" IN ('active', 'replaced', 'removed')),
	CONSTRAINT "installed_assets_ended_check" CHECK (("installed_assets"."status" = 'active') = ("installed_assets"."ended_on" IS NULL)
        AND ("installed_assets"."status" = 'replaced') = ("installed_assets"."replaced_by_id" IS NOT NULL)),
	CONSTRAINT "installed_assets_warranty_check" CHECK ("installed_assets"."product_warranty_months" IS NULL OR "installed_assets"."product_warranty_months" BETWEEN 0 AND 1200)
);
--> statement-breakpoint
CREATE TABLE "service_agreements" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"customer_id" uuid,
	"plan_id" uuid NOT NULL,
	"plan_name" text NOT NULL,
	"visits_per_year" integer NOT NULL,
	"price_cents" integer NOT NULL,
	"currency" text NOT NULL,
	"term_months" integer NOT NULL,
	"checklist" text[] DEFAULT '{}'::text[] NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"starts_on" date NOT NULL,
	"term" integer DEFAULT 1 NOT NULL,
	"term_starts_on" date NOT NULL,
	"term_ends_on" date NOT NULL,
	"auto_renew" boolean DEFAULT true NOT NULL,
	"next_visit_due_on" date,
	"invoice_id" uuid,
	"notes" text,
	"ended_at" timestamp with time zone,
	"end_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "service_agreements_company_id_key" UNIQUE("company_id","id"),
	CONSTRAINT "service_agreements_status_check" CHECK ("service_agreements"."status" IN ('active', 'cancelled', 'expired')),
	CONSTRAINT "service_agreements_numbers_check" CHECK ("service_agreements"."visits_per_year" BETWEEN 1 AND 12 AND "service_agreements"."price_cents" >= 0
        AND "service_agreements"."term_months" BETWEEN 1 AND 60 AND "service_agreements"."term" >= 1
        AND "service_agreements"."term_ends_on" > "service_agreements"."term_starts_on"),
	CONSTRAINT "service_agreements_ended_check" CHECK (("service_agreements"."status" = 'active') = ("service_agreements"."ended_at" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "service_plans" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"visits_per_year" integer NOT NULL,
	"price_cents" integer NOT NULL,
	"term_months" integer DEFAULT 12 NOT NULL,
	"checklist" text[] DEFAULT '{}'::text[] NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "service_plans_company_id_key" UNIQUE("company_id","id"),
	CONSTRAINT "service_plans_numbers_check" CHECK ("service_plans"."visits_per_year" BETWEEN 1 AND 12 AND "service_plans"."price_cents" >= 0
        AND "service_plans"."term_months" BETWEEN 1 AND 60 AND cardinality("service_plans"."checklist") <= 50)
);
--> statement-breakpoint
CREATE TABLE "service_visit_items" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"visit_id" uuid NOT NULL,
	"asset_id" uuid,
	"action" text NOT NULL,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "service_visit_items_action_check" CHECK ("service_visit_items"."action" IN ('checked', 'cleaned', 'adjusted', 'lamp_replaced', 'repaired', 'replaced', 'removed', 'added', 'other'))
);
--> statement-breakpoint
CREATE TABLE "service_visits" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"agreement_id" uuid,
	"kind" text NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"title" text NOT NULL,
	"due_on" date,
	"appointment_id" uuid,
	"checklist" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"notes" text,
	"summary" text,
	"completed_at" timestamp with time zone,
	"completed_by" uuid,
	"cancel_reason" text,
	"document_id" uuid,
	"send_report" boolean DEFAULT true NOT NULL,
	"report_sent_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "service_visits_company_id_key" UNIQUE("company_id","id"),
	CONSTRAINT "service_visits_kind_check" CHECK ("service_visits"."kind" IN ('maintenance', 'repair', 'warranty')),
	CONSTRAINT "service_visits_status_check" CHECK ("service_visits"."status" IN ('open', 'completed', 'cancelled')),
	CONSTRAINT "service_visits_completed_check" CHECK ("service_visits"."status" <> 'completed' OR ("service_visits"."completed_at" IS NOT NULL AND "service_visits"."document_id" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "warranty_claims" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"asset_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"visit_id" uuid,
	"cover" text NOT NULL,
	"issue" text NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"in_warranty" boolean NOT NULL,
	"manufacturer_ref" text,
	"decision_notes" text,
	"resolution" text,
	"resolution_notes" text,
	"replacement_asset_id" uuid,
	"submitted_at" timestamp with time zone,
	"decided_at" timestamp with time zone,
	"resolved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "warranty_claims_cover_check" CHECK ("warranty_claims"."cover" IN ('product', 'labor')),
	CONSTRAINT "warranty_claims_status_check" CHECK ("warranty_claims"."status" IN ('open', 'submitted', 'approved', 'denied', 'resolved')),
	CONSTRAINT "warranty_claims_resolution_check" CHECK (("warranty_claims"."status" = 'resolved') = ("warranty_claims"."resolution" IS NOT NULL)
        AND ("warranty_claims"."resolution" IS NULL OR "warranty_claims"."resolution" IN ('repaired', 'replaced', 'credited', 'none')))
);
--> statement-breakpoint
ALTER TABLE "accessories" DROP CONSTRAINT "accessories_numbers_check";--> statement-breakpoint
ALTER TABLE "fixtures" DROP CONSTRAINT "fixtures_specs_check";--> statement-breakpoint
ALTER TABLE "documents" DROP CONSTRAINT "documents_kind_check";--> statement-breakpoint
ALTER TABLE "company_settings" ADD COLUMN "labor_warranty_months" integer DEFAULT 12 NOT NULL;--> statement-breakpoint
ALTER TABLE "company_settings" ADD COLUMN "care_reminder_days" integer DEFAULT 21 NOT NULL;--> statement-breakpoint
ALTER TABLE "accessories" ADD COLUMN "warranty_months" integer;--> statement-breakpoint
ALTER TABLE "fixtures" ADD COLUMN "warranty_months" integer;--> statement-breakpoint
ALTER TABLE "care_reminders" ADD CONSTRAINT "care_reminders_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "installed_assets" ADD CONSTRAINT "installed_assets_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "installed_assets" ADD CONSTRAINT "installed_assets_fixture_id_fixtures_id_fk" FOREIGN KEY ("fixture_id") REFERENCES "public"."fixtures"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "installed_assets" ADD CONSTRAINT "installed_assets_accessory_id_accessories_id_fk" FOREIGN KEY ("accessory_id") REFERENCES "public"."accessories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "installed_assets" ADD CONSTRAINT "installed_assets_property_fk" FOREIGN KEY ("company_id","property_id") REFERENCES "public"."properties"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "installed_assets" ADD CONSTRAINT "installed_assets_project_fk" FOREIGN KEY ("company_id","project_id") REFERENCES "public"."projects"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "installed_assets" ADD CONSTRAINT "installed_assets_replaced_by_fk" FOREIGN KEY ("company_id","replaced_by_id") REFERENCES "public"."installed_assets"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_agreements" ADD CONSTRAINT "service_agreements_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_agreements" ADD CONSTRAINT "service_agreements_property_fk" FOREIGN KEY ("company_id","property_id") REFERENCES "public"."properties"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_agreements" ADD CONSTRAINT "service_agreements_project_fk" FOREIGN KEY ("company_id","project_id") REFERENCES "public"."projects"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_agreements" ADD CONSTRAINT "service_agreements_customer_fk" FOREIGN KEY ("company_id","customer_id") REFERENCES "public"."customers"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_agreements" ADD CONSTRAINT "service_agreements_plan_fk" FOREIGN KEY ("company_id","plan_id") REFERENCES "public"."service_plans"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_agreements" ADD CONSTRAINT "service_agreements_invoice_fk" FOREIGN KEY ("company_id","invoice_id") REFERENCES "public"."invoices"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_plans" ADD CONSTRAINT "service_plans_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_visit_items" ADD CONSTRAINT "service_visit_items_visit_fk" FOREIGN KEY ("company_id","visit_id") REFERENCES "public"."service_visits"("company_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_visit_items" ADD CONSTRAINT "service_visit_items_asset_fk" FOREIGN KEY ("company_id","asset_id") REFERENCES "public"."installed_assets"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_visits" ADD CONSTRAINT "service_visits_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_visits" ADD CONSTRAINT "service_visits_property_fk" FOREIGN KEY ("company_id","property_id") REFERENCES "public"."properties"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_visits" ADD CONSTRAINT "service_visits_project_fk" FOREIGN KEY ("company_id","project_id") REFERENCES "public"."projects"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_visits" ADD CONSTRAINT "service_visits_agreement_fk" FOREIGN KEY ("company_id","agreement_id") REFERENCES "public"."service_agreements"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_visits" ADD CONSTRAINT "service_visits_appointment_fk" FOREIGN KEY ("company_id","appointment_id") REFERENCES "public"."appointments"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_visits" ADD CONSTRAINT "service_visits_document_fk" FOREIGN KEY ("company_id","document_id") REFERENCES "public"."documents"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "warranty_claims" ADD CONSTRAINT "warranty_claims_asset_fk" FOREIGN KEY ("company_id","asset_id") REFERENCES "public"."installed_assets"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "warranty_claims" ADD CONSTRAINT "warranty_claims_property_fk" FOREIGN KEY ("company_id","property_id") REFERENCES "public"."properties"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "warranty_claims" ADD CONSTRAINT "warranty_claims_visit_fk" FOREIGN KEY ("company_id","visit_id") REFERENCES "public"."service_visits"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "warranty_claims" ADD CONSTRAINT "warranty_claims_replacement_fk" FOREIGN KEY ("company_id","replacement_asset_id") REFERENCES "public"."installed_assets"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "installed_assets_source_key" ON "installed_assets" USING btree ("company_id","source_id") WHERE "installed_assets"."source_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "installed_assets_property_idx" ON "installed_assets" USING btree ("property_id","status");--> statement-breakpoint
CREATE INDEX "installed_assets_product_warranty_idx" ON "installed_assets" USING btree ("company_id","product_warranty_ends_on") WHERE "installed_assets"."status" = 'active';--> statement-breakpoint
CREATE INDEX "installed_assets_labor_warranty_idx" ON "installed_assets" USING btree ("company_id","labor_warranty_ends_on") WHERE "installed_assets"."status" = 'active';--> statement-breakpoint
CREATE UNIQUE INDEX "service_agreements_active_key" ON "service_agreements" USING btree ("company_id","property_id") WHERE "service_agreements"."status" = 'active';--> statement-breakpoint
CREATE INDEX "service_agreements_next_visit_idx" ON "service_agreements" USING btree ("company_id","next_visit_due_on") WHERE "service_agreements"."status" = 'active';--> statement-breakpoint
CREATE INDEX "service_agreements_term_end_idx" ON "service_agreements" USING btree ("company_id","term_ends_on") WHERE "service_agreements"."status" = 'active';--> statement-breakpoint
CREATE INDEX "service_visit_items_visit_idx" ON "service_visit_items" USING btree ("visit_id","created_at");--> statement-breakpoint
CREATE INDEX "service_visit_items_asset_idx" ON "service_visit_items" USING btree ("asset_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "service_visits_open_maintenance_key" ON "service_visits" USING btree ("agreement_id") WHERE "service_visits"."status" = 'open' AND "service_visits"."kind" = 'maintenance';--> statement-breakpoint
CREATE INDEX "service_visits_company_status_idx" ON "service_visits" USING btree ("company_id","status","due_on");--> statement-breakpoint
CREATE INDEX "service_visits_property_idx" ON "service_visits" USING btree ("property_id","created_at");--> statement-breakpoint
CREATE INDEX "service_visits_appointment_idx" ON "service_visits" USING btree ("appointment_id");--> statement-breakpoint
CREATE INDEX "service_visits_document_idx" ON "service_visits" USING btree ("document_id");--> statement-breakpoint
CREATE INDEX "warranty_claims_company_status_idx" ON "warranty_claims" USING btree ("company_id","status","created_at");--> statement-breakpoint
CREATE INDEX "warranty_claims_asset_idx" ON "warranty_claims" USING btree ("asset_id","created_at");--> statement-breakpoint
ALTER TABLE "accessories" ADD CONSTRAINT "accessories_numbers_check" CHECK (("accessories"."capacity_w" IS NULL OR "accessories"."capacity_w" > 0) AND ("accessories"."pack_size" IS NULL OR "accessories"."pack_size" > 0)
        AND ("accessories"."warranty_months" IS NULL OR "accessories"."warranty_months" BETWEEN 0 AND 1200));--> statement-breakpoint
ALTER TABLE "fixtures" ADD CONSTRAINT "fixtures_specs_check" CHECK (("fixtures"."beam_angle_deg" IS NULL OR "fixtures"."beam_angle_deg" BETWEEN 1 AND 360)
        AND ("fixtures"."lumens" IS NULL OR "fixtures"."lumens" >= 0)
        AND ("fixtures"."wattage" IS NULL OR "fixtures"."wattage" >= 0)
        AND ("fixtures"."color_temp_k" IS NULL OR "fixtures"."color_temp_k" BETWEEN 1000 AND 10000)
        AND ("fixtures"."warranty_months" IS NULL OR "fixtures"."warranty_months" BETWEEN 0 AND 1200));--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_kind_check" CHECK ("documents"."kind" IN ('project_summary', 'proposal', 'signed_proposal', 'lighting_plan', 'invoice', 'purchase_order', 'handover_pack', 'service_report'));