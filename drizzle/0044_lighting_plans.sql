CREATE TABLE "lighting_plans" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"base_kind" text DEFAULT 'blank' NOT NULL,
	"base_media_id" uuid,
	"width" double precision NOT NULL,
	"height" double precision NOT NULL,
	"feet_per_unit" double precision DEFAULT 1 NOT NULL,
	"north_deg" integer,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "lighting_plans_project_key" UNIQUE("project_id"),
	CONSTRAINT "lighting_plans_company_id_key" UNIQUE("company_id","id"),
	CONSTRAINT "lighting_plans_base_kind_check" CHECK ("lighting_plans"."base_kind" IN ('blank', 'satellite', 'drawing')),
	CONSTRAINT "lighting_plans_numbers_check" CHECK ("lighting_plans"."width" > 0 AND "lighting_plans"."width" <= 100000 AND "lighting_plans"."height" > 0 AND "lighting_plans"."height" <= 100000
        AND "lighting_plans"."feet_per_unit" > 0 AND "lighting_plans"."feet_per_unit" <= 1000
        AND ("lighting_plans"."north_deg" IS NULL OR "lighting_plans"."north_deg" BETWEEN 0 AND 359))
);
--> statement-breakpoint
CREATE TABLE "plan_fixture_placements" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"plan_fixture_id" uuid NOT NULL,
	"placement_id" uuid NOT NULL,
	CONSTRAINT "plan_fixture_placements_placement_key" UNIQUE("company_id","placement_id")
);
--> statement-breakpoint
CREATE TABLE "plan_fixtures" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"plan_id" uuid NOT NULL,
	"fixture_id" uuid NOT NULL,
	"x" double precision NOT NULL,
	"y" double precision NOT NULL,
	"aim_deg" integer,
	"rise_ft" double precision DEFAULT 0 NOT NULL,
	"label" text,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "plan_fixtures_company_id_key" UNIQUE("company_id","id"),
	CONSTRAINT "plan_fixtures_values_check" CHECK (("plan_fixtures"."aim_deg" IS NULL OR "plan_fixtures"."aim_deg" BETWEEN 0 AND 359)
        AND "plan_fixtures"."rise_ft" BETWEEN 0 AND 200)
);
--> statement-breakpoint
CREATE TABLE "plan_markers" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"plan_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"transformer_id" uuid,
	"x" double precision NOT NULL,
	"y" double precision NOT NULL,
	"label" text,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "plan_markers_transformer_key" UNIQUE("company_id","transformer_id"),
	CONSTRAINT "plan_markers_kind_check" CHECK ("plan_markers"."kind" IN ('transformer', 'hub', 'note')),
	CONSTRAINT "plan_markers_transformer_check" CHECK (("plan_markers"."kind" = 'transformer') = ("plan_markers"."transformer_id" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "plan_run_fixtures" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"run_id" uuid NOT NULL,
	"plan_fixture_id" uuid NOT NULL,
	CONSTRAINT "plan_run_fixtures_fixture_key" UNIQUE("company_id","plan_fixture_id")
);
--> statement-breakpoint
CREATE TABLE "plan_wire_runs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"plan_id" uuid NOT NULL,
	"wire_run_id" uuid NOT NULL,
	"path" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "plan_wire_runs_company_id_key" UNIQUE("company_id","id"),
	CONSTRAINT "plan_wire_runs_wire_run_key" UNIQUE("company_id","wire_run_id")
);
--> statement-breakpoint
CREATE TABLE "plan_zones" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"plan_id" uuid NOT NULL,
	"name" text NOT NULL,
	"color" text,
	"points" jsonb NOT NULL,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "plan_zones_color_check" CHECK ("plan_zones"."color" IS NULL OR "plan_zones"."color" ~ '^#[0-9A-Fa-f]{6}$')
);
--> statement-breakpoint
ALTER TABLE "documents" DROP CONSTRAINT "documents_kind_check";--> statement-breakpoint
ALTER TABLE "site_wire_run_fixtures" ADD COLUMN "plan_fixture_id" uuid;--> statement-breakpoint
ALTER TABLE "fixture_placements" ADD CONSTRAINT "fixture_placements_company_id_key" UNIQUE("company_id","id");--> statement-breakpoint
ALTER TABLE "lighting_plans" ADD CONSTRAINT "lighting_plans_project_fk" FOREIGN KEY ("company_id","project_id") REFERENCES "public"."projects"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lighting_plans" ADD CONSTRAINT "lighting_plans_base_media_fk" FOREIGN KEY ("company_id","base_media_id") REFERENCES "public"."media_assets"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plan_fixture_placements" ADD CONSTRAINT "plan_fixture_placements_fixture_fk" FOREIGN KEY ("company_id","plan_fixture_id") REFERENCES "public"."plan_fixtures"("company_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plan_fixture_placements" ADD CONSTRAINT "plan_fixture_placements_placement_fk" FOREIGN KEY ("company_id","placement_id") REFERENCES "public"."fixture_placements"("company_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plan_fixtures" ADD CONSTRAINT "plan_fixtures_fixture_id_fixtures_id_fk" FOREIGN KEY ("fixture_id") REFERENCES "public"."fixtures"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plan_fixtures" ADD CONSTRAINT "plan_fixtures_plan_fk" FOREIGN KEY ("company_id","plan_id") REFERENCES "public"."lighting_plans"("company_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plan_markers" ADD CONSTRAINT "plan_markers_plan_fk" FOREIGN KEY ("company_id","plan_id") REFERENCES "public"."lighting_plans"("company_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plan_markers" ADD CONSTRAINT "plan_markers_transformer_fk" FOREIGN KEY ("company_id","transformer_id") REFERENCES "public"."site_transformers"("company_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plan_run_fixtures" ADD CONSTRAINT "plan_run_fixtures_run_fk" FOREIGN KEY ("company_id","run_id") REFERENCES "public"."plan_wire_runs"("company_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plan_run_fixtures" ADD CONSTRAINT "plan_run_fixtures_fixture_fk" FOREIGN KEY ("company_id","plan_fixture_id") REFERENCES "public"."plan_fixtures"("company_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plan_wire_runs" ADD CONSTRAINT "plan_wire_runs_plan_fk" FOREIGN KEY ("company_id","plan_id") REFERENCES "public"."lighting_plans"("company_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plan_wire_runs" ADD CONSTRAINT "plan_wire_runs_wire_run_fk" FOREIGN KEY ("company_id","wire_run_id") REFERENCES "public"."site_wire_runs"("company_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plan_zones" ADD CONSTRAINT "plan_zones_plan_fk" FOREIGN KEY ("company_id","plan_id") REFERENCES "public"."lighting_plans"("company_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "plan_fixture_placements_fixture_idx" ON "plan_fixture_placements" USING btree ("plan_fixture_id");--> statement-breakpoint
CREATE INDEX "plan_fixtures_plan_idx" ON "plan_fixtures" USING btree ("plan_id","created_at");--> statement-breakpoint
CREATE INDEX "plan_markers_plan_idx" ON "plan_markers" USING btree ("plan_id","created_at");--> statement-breakpoint
CREATE INDEX "plan_run_fixtures_run_idx" ON "plan_run_fixtures" USING btree ("run_id");--> statement-breakpoint
CREATE INDEX "plan_wire_runs_plan_idx" ON "plan_wire_runs" USING btree ("plan_id","created_at");--> statement-breakpoint
CREATE INDEX "plan_zones_plan_idx" ON "plan_zones" USING btree ("plan_id","created_at");--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_kind_check" CHECK ("documents"."kind" IN ('project_summary', 'proposal', 'signed_proposal', 'lighting_plan'));