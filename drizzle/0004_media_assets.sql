CREATE TABLE "media_assets" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"storage_key" text NOT NULL,
	"content_type" text NOT NULL,
	"byte_size" bigint,
	"width" integer,
	"height" integer,
	"filename" text,
	"uploaded_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "media_assets_company_id_key" UNIQUE("company_id","id"),
	CONSTRAINT "media_assets_storage_key_key" UNIQUE("storage_key"),
	CONSTRAINT "media_assets_kind_check" CHECK ("media_assets"."kind" IN ('site_photo', 'render')),
	CONSTRAINT "media_assets_status_check" CHECK ("media_assets"."status" IN ('pending', 'ready', 'failed'))
);
--> statement-breakpoint
ALTER TABLE "scenes" ADD COLUMN "photo_media_id" uuid;--> statement-breakpoint
ALTER TABLE "media_assets" ADD CONSTRAINT "media_assets_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_assets" ADD CONSTRAINT "media_assets_project_fk" FOREIGN KEY ("company_id","project_id") REFERENCES "public"."projects"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "media_assets_project_idx" ON "media_assets" USING btree ("project_id","created_at") WHERE "media_assets"."deleted_at" IS NULL;--> statement-breakpoint
ALTER TABLE "scenes" ADD CONSTRAINT "scenes_photo_fk" FOREIGN KEY ("company_id","photo_media_id") REFERENCES "public"."media_assets"("company_id","id") ON DELETE no action ON UPDATE no action;