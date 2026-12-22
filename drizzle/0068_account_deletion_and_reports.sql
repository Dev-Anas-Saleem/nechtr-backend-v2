CREATE TABLE "account_deletions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"source" text NOT NULL,
	"firebase_uid" text,
	"email" text,
	"closed_companies" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"avatar_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"requested_at" timestamp with time zone DEFAULT now() NOT NULL,
	"sign_in_deleted_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_error" text,
	CONSTRAINT "account_deletions_user_key" UNIQUE("user_id"),
	CONSTRAINT "account_deletions_source_check" CHECK ("account_deletions"."source" IN ('app', 'web'))
);
--> statement-breakpoint
CREATE TABLE "company_closures" (
	"company_id" uuid PRIMARY KEY NOT NULL,
	"closed_by" uuid NOT NULL,
	"closed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"erase_after" timestamp with time zone NOT NULL,
	"processed_at" timestamp with time zone,
	"erased_at" timestamp with time zone,
	"cleanup" jsonb,
	"completed_at" timestamp with time zone,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_error" text
);
--> statement-breakpoint
CREATE TABLE "content_reports" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"render_id" uuid,
	"video_id" uuid,
	"reason" text NOT NULL,
	"details" text,
	"status" text DEFAULT 'open' NOT NULL,
	"outcome" text,
	"staff_note" text,
	"resolved_by" uuid,
	"resolved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "content_reports_target_check" CHECK (num_nonnulls("content_reports"."render_id", "content_reports"."video_id") = 1),
	CONSTRAINT "content_reports_reason_check" CHECK ("content_reports"."reason" IN ('sexual', 'violent', 'hateful', 'illegal_or_dangerous', 'real_person', 'inaccurate', 'other')),
	CONSTRAINT "content_reports_state_check" CHECK (("content_reports"."status" = 'open' AND "content_reports"."outcome" IS NULL)
        OR ("content_reports"."status" = 'resolved' AND "content_reports"."outcome" IN ('removed', 'kept')))
);
--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "deleted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "renders" ADD COLUMN "removed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "design_videos" ADD COLUMN "removed_at" timestamp with time zone;--> statement-breakpoint
-- Moved up: the foreign key from content_reports needs it.
ALTER TABLE "design_videos" ADD CONSTRAINT "design_videos_company_id_key" UNIQUE("company_id","id");--> statement-breakpoint
ALTER TABLE "account_deletions" ADD CONSTRAINT "account_deletions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "company_closures" ADD CONSTRAINT "company_closures_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "content_reports" ADD CONSTRAINT "content_reports_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "content_reports" ADD CONSTRAINT "content_reports_project_fk" FOREIGN KEY ("company_id","project_id") REFERENCES "public"."projects"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "content_reports" ADD CONSTRAINT "content_reports_render_fk" FOREIGN KEY ("company_id","render_id") REFERENCES "public"."renders"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "content_reports" ADD CONSTRAINT "content_reports_video_fk" FOREIGN KEY ("company_id","video_id") REFERENCES "public"."design_videos"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "account_deletions_uid_idx" ON "account_deletions" USING btree ("firebase_uid");--> statement-breakpoint
CREATE INDEX "account_deletions_due_idx" ON "account_deletions" USING btree ("next_attempt_at") WHERE "account_deletions"."completed_at" IS NULL;--> statement-breakpoint
CREATE INDEX "company_closures_due_idx" ON "company_closures" USING btree ("next_attempt_at") WHERE "company_closures"."completed_at" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "content_reports_open_key" ON "content_reports" USING btree ("created_by",coalesce("render_id", "video_id")) WHERE "content_reports"."status" = 'open';--> statement-breakpoint
CREATE INDEX "content_reports_status_idx" ON "content_reports" USING btree ("status","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "users_email_idx" ON "users" USING btree (lower("email"));
