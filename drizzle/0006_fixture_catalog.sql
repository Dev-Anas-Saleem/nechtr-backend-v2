CREATE TABLE "fixture_brands" (
	"id" uuid PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"website" text,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "fixture_brands_name_key" UNIQUE("name")
);
--> statement-breakpoint
CREATE TABLE "fixtures" (
	"id" uuid PRIMARY KEY NOT NULL,
	"brand_id" uuid NOT NULL,
	"model" text NOT NULL,
	"name" text NOT NULL,
	"fixture_type" text NOT NULL,
	"beam_type" text,
	"beam_angle_deg" integer,
	"lumens" integer,
	"wattage" double precision,
	"color_temp_k" integer,
	"voltage" text,
	"finish" text,
	"ip_rating" text,
	"description" text,
	"image_url" text,
	"render_hints" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "fixtures_brand_model_key" UNIQUE("brand_id","model"),
	CONSTRAINT "fixtures_type_check" CHECK ("fixtures"."fixture_type" IN ('path', 'spot', 'flood', 'well', 'wall_wash', 'downlight', 'step', 'hardscape', 'bollard', 'underwater', 'string')),
	CONSTRAINT "fixtures_beam_type_check" CHECK ("fixtures"."beam_type" IS NULL OR "fixtures"."beam_type" IN ('narrow_spot', 'spot', 'narrow_flood', 'flood', 'wide_flood', 'wash', 'omni', 'downward')),
	CONSTRAINT "fixtures_specs_check" CHECK (("fixtures"."beam_angle_deg" IS NULL OR "fixtures"."beam_angle_deg" BETWEEN 1 AND 360)
        AND ("fixtures"."lumens" IS NULL OR "fixtures"."lumens" >= 0)
        AND ("fixtures"."wattage" IS NULL OR "fixtures"."wattage" >= 0)
        AND ("fixtures"."color_temp_k" IS NULL OR "fixtures"."color_temp_k" BETWEEN 1000 AND 10000))
);
--> statement-breakpoint
ALTER TABLE "fixtures" ADD CONSTRAINT "fixtures_brand_id_fixture_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."fixture_brands"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "fixtures_type_idx" ON "fixtures" USING btree ("fixture_type","name");