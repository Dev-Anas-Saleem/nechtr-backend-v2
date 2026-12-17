CREATE TABLE "renders" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"scene_id" uuid NOT NULL,
	"source_media_id" uuid NOT NULL,
	"output_media_id" uuid,
	"job_id" uuid NOT NULL,
	"design" jsonb NOT NULL,
	"prompt" text NOT NULL,
	"provider" text NOT NULL,
	"model" text NOT NULL,
	"provider_prediction_id" text,
	"completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "renders_job_key" UNIQUE("job_id")
);
--> statement-breakpoint
ALTER TABLE "renders" ADD CONSTRAINT "renders_scene_fk" FOREIGN KEY ("company_id","scene_id") REFERENCES "public"."scenes"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "renders" ADD CONSTRAINT "renders_source_media_fk" FOREIGN KEY ("company_id","source_media_id") REFERENCES "public"."media_assets"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "renders" ADD CONSTRAINT "renders_output_media_fk" FOREIGN KEY ("company_id","output_media_id") REFERENCES "public"."media_assets"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "renders_project_idx" ON "renders" USING btree ("project_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "renders_scene_idx" ON "renders" USING btree ("scene_id") WHERE "renders"."output_media_id" IS NOT NULL;