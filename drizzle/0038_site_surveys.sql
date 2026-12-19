CREATE TABLE "site_power_sources" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"survey_id" uuid NOT NULL,
	"label" text NOT NULL,
	"kind" text NOT NULL,
	"location" text,
	"voltage" integer DEFAULT 120 NOT NULL,
	"circuit_amps" integer,
	"gfci" boolean,
	"dedicated_circuit" boolean,
	"weatherproof_cover" boolean,
	"photo_media_id" uuid,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "site_power_sources_company_id_key" UNIQUE("company_id","id"),
	CONSTRAINT "site_power_sources_kind_check" CHECK ("site_power_sources"."kind" IN ('outlet', 'panel', 'existing_transformer', 'other')),
	CONSTRAINT "site_power_sources_numbers_check" CHECK ("site_power_sources"."voltage" BETWEEN 100 AND 480
        AND ("site_power_sources"."circuit_amps" IS NULL OR "site_power_sources"."circuit_amps" BETWEEN 1 AND 400))
);
--> statement-breakpoint
CREATE TABLE "site_survey_areas" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"survey_id" uuid NOT NULL,
	"name" text NOT NULL,
	"kind" text NOT NULL,
	"length_ft" double precision,
	"width_ft" double precision,
	"height_ft" double precision,
	"photo_media_id" uuid,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "site_survey_areas_kind_check" CHECK ("site_survey_areas"."kind" IN ('front_yard', 'back_yard', 'side_yard', 'driveway', 'walkway', 'patio', 'deck', 'garden_bed', 'pool', 'facade', 'tree', 'other')),
	CONSTRAINT "site_survey_areas_size_check" CHECK (("site_survey_areas"."length_ft" IS NULL OR "site_survey_areas"."length_ft" > 0)
        AND ("site_survey_areas"."width_ft" IS NULL OR "site_survey_areas"."width_ft" > 0)
        AND ("site_survey_areas"."height_ft" IS NULL OR "site_survey_areas"."height_ft" > 0))
);
--> statement-breakpoint
CREATE TABLE "site_surveys" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"status" text DEFAULT 'in_progress' NOT NULL,
	"visit_date" date,
	"soil_type" text,
	"has_irrigation" boolean,
	"obstacles" text,
	"existing_lighting" text,
	"access_notes" text,
	"notes" text,
	"completed_at" timestamp with time zone,
	"completed_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "site_surveys_project_key" UNIQUE("project_id"),
	CONSTRAINT "site_surveys_company_id_key" UNIQUE("company_id","id"),
	CONSTRAINT "site_surveys_status_check" CHECK ("site_surveys"."status" IN ('in_progress', 'completed')),
	CONSTRAINT "site_surveys_soil_type_check" CHECK ("site_surveys"."soil_type" IS NULL OR "site_surveys"."soil_type" IN ('loam', 'clay', 'sand', 'rock', 'mixed')),
	CONSTRAINT "site_surveys_completed_check" CHECK (("site_surveys"."status" = 'completed') = ("site_surveys"."completed_at" IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE "site_power_sources" ADD CONSTRAINT "site_power_sources_survey_fk" FOREIGN KEY ("company_id","survey_id") REFERENCES "public"."site_surveys"("company_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_power_sources" ADD CONSTRAINT "site_power_sources_photo_fk" FOREIGN KEY ("company_id","photo_media_id") REFERENCES "public"."media_assets"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_survey_areas" ADD CONSTRAINT "site_survey_areas_survey_fk" FOREIGN KEY ("company_id","survey_id") REFERENCES "public"."site_surveys"("company_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_survey_areas" ADD CONSTRAINT "site_survey_areas_photo_fk" FOREIGN KEY ("company_id","photo_media_id") REFERENCES "public"."media_assets"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_surveys" ADD CONSTRAINT "site_surveys_project_fk" FOREIGN KEY ("company_id","project_id") REFERENCES "public"."projects"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "site_power_sources_survey_idx" ON "site_power_sources" USING btree ("survey_id","created_at");--> statement-breakpoint
CREATE INDEX "site_survey_areas_survey_idx" ON "site_survey_areas" USING btree ("survey_id","created_at");