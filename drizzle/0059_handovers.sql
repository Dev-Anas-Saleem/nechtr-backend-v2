CREATE TABLE "fixture_aiming" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"handover_id" uuid NOT NULL,
	"plan_fixture_id" uuid NOT NULL,
	"fixture_id" uuid,
	"label" text,
	"aim_deg" integer,
	"beam_deg" double precision,
	"brightness_pct" integer,
	"lamp" text,
	"color_temp_k" integer,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "fixture_aiming_fixture_key" UNIQUE("handover_id","plan_fixture_id"),
	CONSTRAINT "fixture_aiming_values_check" CHECK (("fixture_aiming"."aim_deg" IS NULL OR "fixture_aiming"."aim_deg" BETWEEN 0 AND 359)
        AND ("fixture_aiming"."beam_deg" IS NULL OR ("fixture_aiming"."beam_deg" > 0 AND "fixture_aiming"."beam_deg" <= 180))
        AND ("fixture_aiming"."brightness_pct" IS NULL OR ("fixture_aiming"."brightness_pct" BETWEEN 1 AND 100))
        AND ("fixture_aiming"."color_temp_k" IS NULL OR ("fixture_aiming"."color_temp_k" BETWEEN 1000 AND 10000)))
);
--> statement-breakpoint
CREATE TABLE "handover_signoffs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"handover_id" uuid NOT NULL,
	"signer_name" text NOT NULL,
	"signer_email" text,
	"method" text NOT NULL,
	"signature_png" text,
	"consent_text" text NOT NULL,
	"summary_sha256" text NOT NULL,
	"open_punch_items" integer DEFAULT 0 NOT NULL,
	"signed_by" uuid NOT NULL,
	"ip_address" text,
	"user_agent" text,
	"signed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "handover_signoffs_handover_key" UNIQUE("handover_id"),
	CONSTRAINT "handover_signoffs_method_check" CHECK ("handover_signoffs"."method" IN ('typed', 'drawn'))
);
--> statement-breakpoint
CREATE TABLE "handovers" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"install_job_id" uuid NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"controls" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"notes" text,
	"completed_at" timestamp with time zone,
	"completed_by" uuid,
	"document_id" uuid,
	"send_pack" boolean DEFAULT true NOT NULL,
	"pack_sent_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "handovers_company_id_key" UNIQUE("company_id","id"),
	CONSTRAINT "handovers_project_key" UNIQUE("company_id","project_id"),
	CONSTRAINT "handovers_status_check" CHECK ("handovers"."status" IN ('open', 'completed')),
	CONSTRAINT "handovers_completed_check" CHECK ("handovers"."status" <> 'completed' OR ("handovers"."completed_at" IS NOT NULL AND "handovers"."document_id" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "punch_items" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"handover_id" uuid NOT NULL,
	"title" text NOT NULL,
	"notes" text,
	"status" text DEFAULT 'open' NOT NULL,
	"done_at" timestamp with time zone,
	"done_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "punch_items_status_check" CHECK ("punch_items"."status" IN ('open', 'done')),
	CONSTRAINT "punch_items_done_check" CHECK ("punch_items"."status" <> 'done' OR "punch_items"."done_at" IS NOT NULL)
);
--> statement-breakpoint
ALTER TABLE "documents" DROP CONSTRAINT "documents_kind_check";--> statement-breakpoint
ALTER TABLE "company_settings" ADD COLUMN "care_guide" text;--> statement-breakpoint
ALTER TABLE "fixture_aiming" ADD CONSTRAINT "fixture_aiming_fixture_id_fixtures_id_fk" FOREIGN KEY ("fixture_id") REFERENCES "public"."fixtures"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fixture_aiming" ADD CONSTRAINT "fixture_aiming_handover_fk" FOREIGN KEY ("company_id","handover_id") REFERENCES "public"."handovers"("company_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "handover_signoffs" ADD CONSTRAINT "handover_signoffs_handover_fk" FOREIGN KEY ("company_id","handover_id") REFERENCES "public"."handovers"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "handovers" ADD CONSTRAINT "handovers_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "handovers" ADD CONSTRAINT "handovers_project_fk" FOREIGN KEY ("company_id","project_id") REFERENCES "public"."projects"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "handovers" ADD CONSTRAINT "handovers_install_job_fk" FOREIGN KEY ("company_id","install_job_id") REFERENCES "public"."install_jobs"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "punch_items" ADD CONSTRAINT "punch_items_handover_fk" FOREIGN KEY ("company_id","handover_id") REFERENCES "public"."handovers"("company_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "handovers_document_idx" ON "handovers" USING btree ("document_id");--> statement-breakpoint
CREATE INDEX "punch_items_handover_idx" ON "punch_items" USING btree ("handover_id","created_at");--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_kind_check" CHECK ("documents"."kind" IN ('project_summary', 'proposal', 'signed_proposal', 'lighting_plan', 'invoice', 'purchase_order', 'handover_pack'));