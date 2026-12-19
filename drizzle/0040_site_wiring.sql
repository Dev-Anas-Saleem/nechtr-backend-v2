CREATE TABLE "site_transformers" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"survey_id" uuid NOT NULL,
	"label" text NOT NULL,
	"accessory_id" uuid,
	"capacity_w" integer NOT NULL,
	"taps_v" integer[] DEFAULT '{12,13,14,15}'::integer[] NOT NULL,
	"power_source_id" uuid,
	"location" text,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "site_transformers_company_id_key" UNIQUE("company_id","id"),
	CONSTRAINT "site_transformers_numbers_check" CHECK ("site_transformers"."capacity_w" > 0 AND cardinality("site_transformers"."taps_v") BETWEEN 1 AND 24
        AND 0 < ALL("site_transformers"."taps_v") AND 31 > ALL("site_transformers"."taps_v"))
);
--> statement-breakpoint
CREATE TABLE "site_wire_run_fixtures" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"run_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"fixture_id" uuid NOT NULL,
	"quantity" integer DEFAULT 1 NOT NULL,
	"distance_ft" double precision NOT NULL,
	"leg_ft" double precision DEFAULT 0 NOT NULL,
	"label" text,
	CONSTRAINT "site_wire_run_fixtures_position_key" UNIQUE("run_id","position"),
	CONSTRAINT "site_wire_run_fixtures_values_check" CHECK ("site_wire_run_fixtures"."position" >= 0 AND "site_wire_run_fixtures"."quantity" BETWEEN 1 AND 100
        AND "site_wire_run_fixtures"."distance_ft" BETWEEN 0 AND 5000 AND "site_wire_run_fixtures"."leg_ft" BETWEEN 0 AND 1000)
);
--> statement-breakpoint
CREATE TABLE "site_wire_runs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"survey_id" uuid NOT NULL,
	"transformer_id" uuid NOT NULL,
	"label" text NOT NULL,
	"gauge_awg" integer DEFAULT 12 NOT NULL,
	"tap_v" integer,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "site_wire_runs_company_id_key" UNIQUE("company_id","id"),
	CONSTRAINT "site_wire_runs_gauge_check" CHECK ("site_wire_runs"."gauge_awg" IN (6, 8, 10, 12, 14, 16, 18)),
	CONSTRAINT "site_wire_runs_tap_check" CHECK ("site_wire_runs"."tap_v" IS NULL OR "site_wire_runs"."tap_v" BETWEEN 1 AND 30)
);
--> statement-breakpoint
ALTER TABLE "accessories" ADD COLUMN "taps_v" integer[];--> statement-breakpoint
ALTER TABLE "accessories" ADD COLUMN "gauge_awg" integer;--> statement-breakpoint
ALTER TABLE "fixtures" ADD COLUMN "min_voltage" double precision;--> statement-breakpoint
ALTER TABLE "fixtures" ADD COLUMN "max_voltage" double precision;--> statement-breakpoint
ALTER TABLE "site_transformers" ADD CONSTRAINT "site_transformers_accessory_id_accessories_id_fk" FOREIGN KEY ("accessory_id") REFERENCES "public"."accessories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_transformers" ADD CONSTRAINT "site_transformers_survey_fk" FOREIGN KEY ("company_id","survey_id") REFERENCES "public"."site_surveys"("company_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_transformers" ADD CONSTRAINT "site_transformers_power_source_fk" FOREIGN KEY ("company_id","power_source_id") REFERENCES "public"."site_power_sources"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_wire_run_fixtures" ADD CONSTRAINT "site_wire_run_fixtures_fixture_id_fixtures_id_fk" FOREIGN KEY ("fixture_id") REFERENCES "public"."fixtures"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_wire_run_fixtures" ADD CONSTRAINT "site_wire_run_fixtures_run_fk" FOREIGN KEY ("company_id","run_id") REFERENCES "public"."site_wire_runs"("company_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_wire_runs" ADD CONSTRAINT "site_wire_runs_survey_fk" FOREIGN KEY ("company_id","survey_id") REFERENCES "public"."site_surveys"("company_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_wire_runs" ADD CONSTRAINT "site_wire_runs_transformer_fk" FOREIGN KEY ("company_id","transformer_id") REFERENCES "public"."site_transformers"("company_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "site_transformers_survey_idx" ON "site_transformers" USING btree ("survey_id","created_at");--> statement-breakpoint
CREATE INDEX "site_wire_runs_survey_idx" ON "site_wire_runs" USING btree ("survey_id","created_at");--> statement-breakpoint
CREATE INDEX "site_wire_runs_transformer_idx" ON "site_wire_runs" USING btree ("transformer_id");--> statement-breakpoint
CREATE INDEX "accessories_wire_gauge_idx" ON "accessories" USING btree ("gauge_awg") WHERE "accessories"."kind" = 'wire';--> statement-breakpoint
ALTER TABLE "accessories" ADD CONSTRAINT "accessories_electrical_check" CHECK (("accessories"."gauge_awg" IS NULL OR "accessories"."gauge_awg" IN (6, 8, 10, 12, 14, 16, 18))
        AND ("accessories"."taps_v" IS NULL OR (cardinality("accessories"."taps_v") BETWEEN 1 AND 24 AND 0 < ALL("accessories"."taps_v") AND 31 > ALL("accessories"."taps_v"))));--> statement-breakpoint
ALTER TABLE "fixtures" ADD CONSTRAINT "fixtures_voltage_range_check" CHECK (("fixtures"."min_voltage" IS NULL OR "fixtures"."min_voltage" BETWEEN 1 AND 30)
        AND ("fixtures"."max_voltage" IS NULL OR "fixtures"."max_voltage" BETWEEN 1 AND 30)
        AND ("fixtures"."min_voltage" IS NULL OR "fixtures"."max_voltage" IS NULL OR "fixtures"."min_voltage" < "fixtures"."max_voltage"));