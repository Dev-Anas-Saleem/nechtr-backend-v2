CREATE TABLE "bom_lines" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"bom_id" uuid NOT NULL,
	"item_type" text NOT NULL,
	"fixture_id" uuid,
	"accessory_id" uuid,
	"description" text,
	"quantity" integer NOT NULL,
	"source" text NOT NULL,
	"rule_id" uuid,
	"explanation" text,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "bom_lines_item_type_check" CHECK ("bom_lines"."item_type" IN ('fixture', 'accessory', 'custom')),
	CONSTRAINT "bom_lines_source_check" CHECK ("bom_lines"."source" IN ('design', 'bundle', 'voice', 'manual')),
	CONSTRAINT "bom_lines_item_check" CHECK (("bom_lines"."item_type" = 'fixture' AND "bom_lines"."fixture_id" IS NOT NULL AND "bom_lines"."accessory_id" IS NULL)
        OR ("bom_lines"."item_type" = 'accessory' AND "bom_lines"."accessory_id" IS NOT NULL AND "bom_lines"."fixture_id" IS NULL)
        OR ("bom_lines"."item_type" = 'custom' AND "bom_lines"."description" IS NOT NULL AND "bom_lines"."fixture_id" IS NULL AND "bom_lines"."accessory_id" IS NULL)),
	CONSTRAINT "bom_lines_quantity_check" CHECK ("bom_lines"."quantity" >= 0)
);
--> statement-breakpoint
CREATE TABLE "boms" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"name" text NOT NULL,
	"notes" text,
	"design_synced_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "boms_company_id_key" UNIQUE("company_id","id")
);
--> statement-breakpoint
ALTER TABLE "bom_lines" ADD CONSTRAINT "bom_lines_fixture_id_fixtures_id_fk" FOREIGN KEY ("fixture_id") REFERENCES "public"."fixtures"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bom_lines" ADD CONSTRAINT "bom_lines_accessory_id_accessories_id_fk" FOREIGN KEY ("accessory_id") REFERENCES "public"."accessories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bom_lines" ADD CONSTRAINT "bom_lines_bom_fk" FOREIGN KEY ("company_id","bom_id") REFERENCES "public"."boms"("company_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "boms" ADD CONSTRAINT "boms_project_fk" FOREIGN KEY ("company_id","project_id") REFERENCES "public"."projects"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "bom_lines_bom_idx" ON "bom_lines" USING btree ("bom_id");--> statement-breakpoint
CREATE INDEX "boms_project_idx" ON "boms" USING btree ("project_id","created_at");