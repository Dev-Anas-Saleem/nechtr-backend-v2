CREATE TABLE "ai_permissions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"feature" text NOT NULL,
	"disclosure_version" text NOT NULL,
	"allowed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"withdrawn_at" timestamp with time zone,
	CONSTRAINT "ai_permissions_feature_check" CHECK ("ai_permissions"."feature" IN ('night_render', 'motion_video', 'presenter_video', 'voice_list'))
);
--> statement-breakpoint
ALTER TABLE "ai_permissions" ADD CONSTRAINT "ai_permissions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "ai_permissions_active_key" ON "ai_permissions" USING btree ("user_id","feature") WHERE "ai_permissions"."withdrawn_at" IS NULL;--> statement-breakpoint
CREATE INDEX "ai_permissions_user_idx" ON "ai_permissions" USING btree ("user_id","allowed_at" DESC NULLS LAST);