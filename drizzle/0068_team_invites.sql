CREATE TABLE "company_invites" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"email" text NOT NULL,
	"role" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"last_sent_at" timestamp with time zone DEFAULT now() NOT NULL,
	"send_count" integer DEFAULT 1 NOT NULL,
	"accepted_at" timestamp with time zone,
	"accepted_by" uuid,
	"declined_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "company_invites_company_id_key" UNIQUE("company_id","id"),
	CONSTRAINT "company_invites_email_check" CHECK ("company_invites"."email" = lower("company_invites"."email")),
	CONSTRAINT "company_invites_role_check" CHECK ("company_invites"."role" IN ('admin', 'designer', 'sales', 'viewer', 'installer'))
);
--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "invite_id" uuid;--> statement-breakpoint
ALTER TABLE "company_invites" ADD CONSTRAINT "company_invites_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "company_invites_open_email_key" ON "company_invites" USING btree ("company_id","email") WHERE "company_invites"."accepted_at" IS NULL AND "company_invites"."declined_at" IS NULL AND "company_invites"."revoked_at" IS NULL;--> statement-breakpoint
CREATE INDEX "company_invites_email_idx" ON "company_invites" USING btree ("email");--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_invite_fk" FOREIGN KEY ("company_id","invite_id") REFERENCES "public"."company_invites"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "messages_invite_idx" ON "messages" USING btree ("invite_id","created_at");