CREATE TABLE "as_built_changes" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"install_job_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"plan_fixture_id" uuid,
	"fixture_id" uuid,
	"x" double precision,
	"y" double precision,
	"note" text,
	"applied_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "as_built_changes_kind_check" CHECK ("as_built_changes"."kind" IN ('added', 'moved', 'removed', 'replaced')),
	CONSTRAINT "as_built_changes_values_check" CHECK (("as_built_changes"."kind" <> 'added' OR "as_built_changes"."fixture_id" IS NOT NULL)
        AND ("as_built_changes"."kind" <> 'replaced' OR ("as_built_changes"."fixture_id" IS NOT NULL AND "as_built_changes"."plan_fixture_id" IS NOT NULL))
        AND ("as_built_changes"."kind" NOT IN ('moved', 'removed') OR "as_built_changes"."plan_fixture_id" IS NOT NULL)
        AND ("as_built_changes"."kind" <> 'moved' OR ("as_built_changes"."x" IS NOT NULL AND "as_built_changes"."y" IS NOT NULL)))
);
--> statement-breakpoint
CREATE TABLE "checklist_templates" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"name" text NOT NULL,
	"items" jsonb NOT NULL,
	"is_default" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "install_checklist_items" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"install_job_id" uuid NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"section" text,
	"title" text NOT NULL,
	"required" boolean DEFAULT false NOT NULL,
	"done_at" timestamp with time zone,
	"done_by" uuid,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "install_checklist_items_company_id_key" UNIQUE("company_id","id")
);
--> statement-breakpoint
CREATE TABLE "install_crew" (
	"company_id" uuid NOT NULL,
	"install_job_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"role" text DEFAULT 'member' NOT NULL,
	CONSTRAINT "install_crew_pkey" PRIMARY KEY("install_job_id","user_id"),
	CONSTRAINT "install_crew_role_check" CHECK ("install_crew"."role" IN ('lead', 'member'))
);
--> statement-breakpoint
CREATE TABLE "install_jobs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"title" text NOT NULL,
	"status" text DEFAULT 'planned' NOT NULL,
	"notes" text,
	"checklist_template_id" uuid,
	"started_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"completed_by" uuid,
	"completion_notes" text,
	"cancelled_at" timestamp with time zone,
	"cancel_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "install_jobs_company_id_key" UNIQUE("company_id","id"),
	CONSTRAINT "install_jobs_status_check" CHECK ("install_jobs"."status" IN ('planned', 'in_progress', 'completed', 'cancelled')),
	CONSTRAINT "install_jobs_completed_check" CHECK ("install_jobs"."status" <> 'completed' OR "install_jobs"."completed_at" IS NOT NULL)
);
--> statement-breakpoint
CREATE TABLE "install_materials" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"install_job_id" uuid NOT NULL,
	"item_type" text NOT NULL,
	"fixture_id" uuid,
	"accessory_id" uuid,
	"description" text NOT NULL,
	"quantity" double precision NOT NULL,
	"unit" text DEFAULT 'each' NOT NULL,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "install_materials_item_check" CHECK (("install_materials"."item_type" = 'fixture' AND "install_materials"."fixture_id" IS NOT NULL AND "install_materials"."accessory_id" IS NULL)
        OR ("install_materials"."item_type" = 'accessory' AND "install_materials"."accessory_id" IS NOT NULL AND "install_materials"."fixture_id" IS NULL)
        OR ("install_materials"."item_type" = 'custom' AND "install_materials"."fixture_id" IS NULL AND "install_materials"."accessory_id" IS NULL)),
	CONSTRAINT "install_materials_quantity_check" CHECK ("install_materials"."quantity" > 0)
);
--> statement-breakpoint
CREATE TABLE "install_photos" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"install_job_id" uuid NOT NULL,
	"media_id" uuid NOT NULL,
	"phase" text NOT NULL,
	"caption" text,
	"checklist_item_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "install_photos_media_key" UNIQUE("media_id"),
	CONSTRAINT "install_photos_phase_check" CHECK ("install_photos"."phase" IN ('before', 'during', 'after', 'night'))
);
--> statement-breakpoint
ALTER TABLE "media_assets" DROP CONSTRAINT "media_assets_kind_check";--> statement-breakpoint
ALTER TABLE "as_built_changes" ADD CONSTRAINT "as_built_changes_fixture_id_fixtures_id_fk" FOREIGN KEY ("fixture_id") REFERENCES "public"."fixtures"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "as_built_changes" ADD CONSTRAINT "as_built_changes_job_fk" FOREIGN KEY ("company_id","install_job_id") REFERENCES "public"."install_jobs"("company_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "checklist_templates" ADD CONSTRAINT "checklist_templates_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "install_checklist_items" ADD CONSTRAINT "install_checklist_items_job_fk" FOREIGN KEY ("company_id","install_job_id") REFERENCES "public"."install_jobs"("company_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "install_crew" ADD CONSTRAINT "install_crew_job_fk" FOREIGN KEY ("company_id","install_job_id") REFERENCES "public"."install_jobs"("company_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "install_crew" ADD CONSTRAINT "install_crew_member_fk" FOREIGN KEY ("company_id","user_id") REFERENCES "public"."company_memberships"("company_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "install_jobs" ADD CONSTRAINT "install_jobs_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "install_jobs" ADD CONSTRAINT "install_jobs_project_fk" FOREIGN KEY ("company_id","project_id") REFERENCES "public"."projects"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "install_materials" ADD CONSTRAINT "install_materials_fixture_id_fixtures_id_fk" FOREIGN KEY ("fixture_id") REFERENCES "public"."fixtures"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "install_materials" ADD CONSTRAINT "install_materials_accessory_id_accessories_id_fk" FOREIGN KEY ("accessory_id") REFERENCES "public"."accessories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "install_materials" ADD CONSTRAINT "install_materials_job_fk" FOREIGN KEY ("company_id","install_job_id") REFERENCES "public"."install_jobs"("company_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "install_photos" ADD CONSTRAINT "install_photos_job_fk" FOREIGN KEY ("company_id","install_job_id") REFERENCES "public"."install_jobs"("company_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "install_photos" ADD CONSTRAINT "install_photos_media_fk" FOREIGN KEY ("company_id","media_id") REFERENCES "public"."media_assets"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "install_photos" ADD CONSTRAINT "install_photos_checklist_item_fk" FOREIGN KEY ("company_id","checklist_item_id") REFERENCES "public"."install_checklist_items"("company_id","id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "as_built_changes_job_idx" ON "as_built_changes" USING btree ("install_job_id","created_at");--> statement-breakpoint
CREATE INDEX "checklist_templates_company_idx" ON "checklist_templates" USING btree ("company_id","name");--> statement-breakpoint
CREATE UNIQUE INDEX "checklist_templates_default_key" ON "checklist_templates" USING btree ("company_id") WHERE "checklist_templates"."is_default";--> statement-breakpoint
CREATE INDEX "install_checklist_items_job_idx" ON "install_checklist_items" USING btree ("install_job_id","position");--> statement-breakpoint
CREATE INDEX "install_crew_user_idx" ON "install_crew" USING btree ("company_id","user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "install_crew_lead_key" ON "install_crew" USING btree ("install_job_id") WHERE "install_crew"."role" = 'lead';--> statement-breakpoint
CREATE UNIQUE INDEX "install_jobs_live_key" ON "install_jobs" USING btree ("company_id","project_id") WHERE "install_jobs"."status" <> 'cancelled';--> statement-breakpoint
CREATE INDEX "install_jobs_company_status_idx" ON "install_jobs" USING btree ("company_id","status","created_at");--> statement-breakpoint
CREATE INDEX "install_materials_job_idx" ON "install_materials" USING btree ("install_job_id","created_at");--> statement-breakpoint
CREATE INDEX "install_photos_job_idx" ON "install_photos" USING btree ("install_job_id","created_at");--> statement-breakpoint
ALTER TABLE "media_assets" ADD CONSTRAINT "media_assets_kind_check" CHECK ("media_assets"."kind" IN ('site_photo', 'render', 'video', 'install_photo'));