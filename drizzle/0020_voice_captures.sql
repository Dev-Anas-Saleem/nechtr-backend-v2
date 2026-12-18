CREATE TABLE "voice_captures" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"bom_id" uuid NOT NULL,
	"transcript" text NOT NULL,
	"status" text DEFAULT 'parsing' NOT NULL,
	"parser" text,
	"items" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"job_id" uuid,
	"applied_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "voice_captures_job_key" UNIQUE("job_id"),
	CONSTRAINT "voice_captures_status_check" CHECK ("voice_captures"."status" IN ('parsing', 'ready', 'applied', 'failed'))
);
--> statement-breakpoint
ALTER TABLE "voice_captures" ADD CONSTRAINT "voice_captures_bom_fk" FOREIGN KEY ("company_id","bom_id") REFERENCES "public"."boms"("company_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "voice_captures_bom_idx" ON "voice_captures" USING btree ("bom_id","created_at");