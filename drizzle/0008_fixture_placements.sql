CREATE TABLE "fixture_placements" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"scene_id" uuid NOT NULL,
	"fixture_id" uuid NOT NULL,
	"x" double precision NOT NULL,
	"y" double precision NOT NULL,
	"aim_deg" integer,
	"intensity" double precision,
	"label" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "fixture_placements_values_check" CHECK ("fixture_placements"."x" BETWEEN 0 AND 1 AND "fixture_placements"."y" BETWEEN 0 AND 1
        AND ("fixture_placements"."aim_deg" IS NULL OR "fixture_placements"."aim_deg" BETWEEN 0 AND 359)
        AND ("fixture_placements"."intensity" IS NULL OR "fixture_placements"."intensity" BETWEEN 0 AND 1))
);
--> statement-breakpoint
ALTER TABLE "fixture_placements" ADD CONSTRAINT "fixture_placements_fixture_id_fixtures_id_fk" FOREIGN KEY ("fixture_id") REFERENCES "public"."fixtures"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fixture_placements" ADD CONSTRAINT "fixture_placements_scene_fk" FOREIGN KEY ("company_id","scene_id") REFERENCES "public"."scenes"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "fixture_placements_scene_idx" ON "fixture_placements" USING btree ("scene_id");--> statement-breakpoint
CREATE INDEX "fixture_placements_project_idx" ON "fixture_placements" USING btree ("project_id");