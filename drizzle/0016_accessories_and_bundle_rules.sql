CREATE TABLE "accessories" (
	"id" uuid PRIMARY KEY NOT NULL,
	"brand_id" uuid NOT NULL,
	"model" text NOT NULL,
	"name" text NOT NULL,
	"kind" text NOT NULL,
	"unit" text DEFAULT 'each' NOT NULL,
	"capacity_w" integer,
	"pack_size" integer,
	"description" text,
	"aliases" text[] DEFAULT '{}'::text[] NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "accessories_brand_model_key" UNIQUE("brand_id","model"),
	CONSTRAINT "accessories_kind_check" CHECK ("accessories"."kind" IN ('transformer', 'wire', 'connector', 'hub', 'mount', 'stake', 'lamp', 'timer', 'other')),
	CONSTRAINT "accessories_unit_check" CHECK ("accessories"."unit" IN ('each', 'ft')),
	CONSTRAINT "accessories_numbers_check" CHECK (("accessories"."capacity_w" IS NULL OR "accessories"."capacity_w" > 0) AND ("accessories"."pack_size" IS NULL OR "accessories"."pack_size" > 0))
);
--> statement-breakpoint
CREATE TABLE "bundle_rules" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid,
	"name" text NOT NULL,
	"fixture_id" uuid,
	"fixture_type" text,
	"accessory_id" uuid NOT NULL,
	"mode" text NOT NULL,
	"quantity" double precision DEFAULT 1 NOT NULL,
	"group_size" integer,
	"load_factor" double precision,
	"replaces_rule_id" uuid,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "bundle_rules_mode_check" CHECK ("bundle_rules"."mode" IN ('per_fixture', 'per_group', 'per_watts')),
	CONSTRAINT "bundle_rules_fixture_type_check" CHECK ("bundle_rules"."fixture_type" IS NULL OR "bundle_rules"."fixture_type" IN ('path', 'spot', 'flood', 'well', 'wall_wash', 'downlight', 'step', 'hardscape', 'bollard', 'underwater', 'string')),
	CONSTRAINT "bundle_rules_target_check" CHECK ("bundle_rules"."fixture_id" IS NULL OR "bundle_rules"."fixture_type" IS NULL),
	CONSTRAINT "bundle_rules_values_check" CHECK ("bundle_rules"."quantity" > 0
        AND ("bundle_rules"."mode" <> 'per_group' OR "bundle_rules"."group_size" > 0)
        AND ("bundle_rules"."mode" <> 'per_watts' OR ("bundle_rules"."load_factor" > 0 AND "bundle_rules"."load_factor" <= 1))),
	CONSTRAINT "bundle_rules_replaces_check" CHECK ("bundle_rules"."replaces_rule_id" IS NULL OR "bundle_rules"."company_id" IS NOT NULL)
);
--> statement-breakpoint
ALTER TABLE "accessories" ADD CONSTRAINT "accessories_brand_id_fixture_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."fixture_brands"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bundle_rules" ADD CONSTRAINT "bundle_rules_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bundle_rules" ADD CONSTRAINT "bundle_rules_fixture_id_fixtures_id_fk" FOREIGN KEY ("fixture_id") REFERENCES "public"."fixtures"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bundle_rules" ADD CONSTRAINT "bundle_rules_accessory_id_accessories_id_fk" FOREIGN KEY ("accessory_id") REFERENCES "public"."accessories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bundle_rules" ADD CONSTRAINT "bundle_rules_replaces_rule_id_bundle_rules_id_fk" FOREIGN KEY ("replaces_rule_id") REFERENCES "public"."bundle_rules"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "accessories_kind_idx" ON "accessories" USING btree ("kind","name");--> statement-breakpoint
CREATE INDEX "bundle_rules_company_idx" ON "bundle_rules" USING btree ("company_id");