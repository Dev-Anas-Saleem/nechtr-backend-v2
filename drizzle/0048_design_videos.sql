CREATE TABLE "design_videos" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"render_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"style" text,
	"presenter_id" uuid,
	"script" text,
	"prompt" text,
	"duration_seconds" integer,
	"provider" text NOT NULL,
	"model" text NOT NULL,
	"provider_job_id" text,
	"output_media_id" uuid,
	"job_id" uuid NOT NULL,
	"completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "design_videos_job_key" UNIQUE("job_id"),
	CONSTRAINT "design_videos_kind_check" CHECK ("design_videos"."kind" IN ('motion', 'presenter')),
	CONSTRAINT "design_videos_shape_check" CHECK (("design_videos"."kind" = 'motion' AND "design_videos"."style" IN ('lights_on', 'night_drift') AND "design_videos"."presenter_id" IS NULL)
        OR ("design_videos"."kind" = 'presenter' AND "design_videos"."style" IS NULL AND "design_videos"."presenter_id" IS NOT NULL AND "design_videos"."script" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "video_presenters" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"user_id" uuid,
	"name" text NOT NULL,
	"avatar_id" text NOT NULL,
	"voice_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"archived_at" timestamp with time zone,
	CONSTRAINT "video_presenters_company_id_key" UNIQUE("company_id","id")
);
--> statement-breakpoint
ALTER TABLE "media_assets" DROP CONSTRAINT "media_assets_kind_check";--> statement-breakpoint
ALTER TABLE "renders" ADD CONSTRAINT "renders_company_id_key" UNIQUE("company_id","id");--> statement-breakpoint
ALTER TABLE "design_videos" ADD CONSTRAINT "design_videos_project_fk" FOREIGN KEY ("company_id","project_id") REFERENCES "public"."projects"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "design_videos" ADD CONSTRAINT "design_videos_render_fk" FOREIGN KEY ("company_id","render_id") REFERENCES "public"."renders"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "design_videos" ADD CONSTRAINT "design_videos_presenter_fk" FOREIGN KEY ("company_id","presenter_id") REFERENCES "public"."video_presenters"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "design_videos" ADD CONSTRAINT "design_videos_output_media_fk" FOREIGN KEY ("company_id","output_media_id") REFERENCES "public"."media_assets"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "video_presenters" ADD CONSTRAINT "video_presenters_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "video_presenters" ADD CONSTRAINT "video_presenters_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "design_videos_project_idx" ON "design_videos" USING btree ("project_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE UNIQUE INDEX "video_presenters_user_key" ON "video_presenters" USING btree ("company_id","user_id") WHERE "video_presenters"."archived_at" IS NULL AND "video_presenters"."user_id" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "media_assets" ADD CONSTRAINT "media_assets_kind_check" CHECK ("media_assets"."kind" IN ('site_photo', 'render', 'video'));