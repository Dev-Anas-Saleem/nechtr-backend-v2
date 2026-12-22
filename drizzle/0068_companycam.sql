CREATE TABLE "companycam_connections" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"external_company_id" text NOT NULL,
	"external_company_name" text NOT NULL,
	"access_token_sealed" text,
	"refresh_token_sealed" text,
	"token_expires_at" timestamp with time zone,
	"webhook_id" text,
	"webhook_token_sealed" text,
	"connected_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "companycam_connections_company_key" UNIQUE("company_id"),
	CONSTRAINT "companycam_connections_status_check" CHECK ("companycam_connections"."status" IN ('active', 'needs_reconnect', 'disconnected')),
	CONSTRAINT "companycam_connections_tokens_check" CHECK ("companycam_connections"."status" <> 'active' OR ("companycam_connections"."access_token_sealed" IS NOT NULL AND "companycam_connections"."refresh_token_sealed" IS NOT NULL AND "companycam_connections"."token_expires_at" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "companycam_photos" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"external_photo_id" text NOT NULL,
	"media_id" uuid,
	"skip_reason" text,
	"taken_by" text,
	"captured_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "companycam_photos_outcome_check" CHECK (("companycam_photos"."media_id" IS NULL) = ("companycam_photos"."skip_reason" IS NOT NULL)),
	CONSTRAINT "companycam_photos_skip_reason_check" CHECK ("companycam_photos"."skip_reason" IS NULL OR "companycam_photos"."skip_reason" IN ('unsupported_type', 'too_large'))
);
--> statement-breakpoint
CREATE TABLE "companycam_project_links" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"external_project_id" text NOT NULL,
	"external_name" text NOT NULL,
	"external_address" text,
	"external_url" text,
	"auto_sync" boolean DEFAULT true NOT NULL,
	"sync_job_id" uuid,
	"last_queued_at" timestamp with time zone,
	"last_synced_at" timestamp with time zone,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "companycam_project_links_project_key" UNIQUE("project_id")
);
--> statement-breakpoint
ALTER TABLE "companycam_connections" ADD CONSTRAINT "companycam_connections_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "companycam_photos" ADD CONSTRAINT "companycam_photos_project_fk" FOREIGN KEY ("company_id","project_id") REFERENCES "public"."projects"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "companycam_photos" ADD CONSTRAINT "companycam_photos_media_fk" FOREIGN KEY ("company_id","media_id") REFERENCES "public"."media_assets"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "companycam_project_links" ADD CONSTRAINT "companycam_project_links_project_fk" FOREIGN KEY ("company_id","project_id") REFERENCES "public"."projects"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "companycam_photos_photo_key" ON "companycam_photos" USING btree ("project_id","external_photo_id");--> statement-breakpoint
CREATE INDEX "companycam_project_links_external_idx" ON "companycam_project_links" USING btree ("company_id","external_project_id");--> statement-breakpoint
CREATE INDEX "companycam_project_links_scan_idx" ON "companycam_project_links" USING btree ("last_queued_at") WHERE "companycam_project_links"."auto_sync";