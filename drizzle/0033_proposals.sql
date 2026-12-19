CREATE TABLE "proposal_options" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"proposal_id" uuid NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"bom_id" uuid,
	"material_cost_cents" integer,
	"labor_hours" double precision DEFAULT 0 NOT NULL,
	"discount_cents" integer DEFAULT 0 NOT NULL,
	"items" jsonb,
	"price" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "proposal_options_company_id_key" UNIQUE("company_id","id"),
	CONSTRAINT "proposal_options_values_check" CHECK ("proposal_options"."labor_hours" >= 0 AND "proposal_options"."discount_cents" >= 0 AND ("proposal_options"."material_cost_cents" IS NULL OR "proposal_options"."material_cost_cents" >= 0))
);
--> statement-breakpoint
CREATE TABLE "proposals" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"customer_id" uuid,
	"number" integer NOT NULL,
	"title" text NOT NULL,
	"intro" text,
	"terms" text,
	"valid_days" integer NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"recommended_option_id" uuid,
	"revision_of" uuid,
	"currency" text DEFAULT 'USD' NOT NULL,
	"pricing" jsonb,
	"sent_at" timestamp with time zone,
	"sent_by" uuid,
	"valid_until" timestamp with time zone,
	"document_id" uuid,
	"signed_document_id" uuid,
	"accepted_option_id" uuid,
	"signed_at" timestamp with time zone,
	"declined_at" timestamp with time zone,
	"decline_reason" text,
	"withdrawn_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "proposals_company_id_key" UNIQUE("company_id","id"),
	CONSTRAINT "proposals_number_key" UNIQUE("company_id","number"),
	CONSTRAINT "proposals_status_check" CHECK ("proposals"."status" IN ('draft', 'sent', 'signed', 'declined', 'withdrawn')),
	CONSTRAINT "proposals_valid_days_check" CHECK ("proposals"."valid_days" BETWEEN 1 AND 365),
	CONSTRAINT "proposals_sent_check" CHECK ("proposals"."status" = 'draft' OR ("proposals"."sent_at" IS NOT NULL AND "proposals"."valid_until" IS NOT NULL AND "proposals"."pricing" IS NOT NULL)),
	CONSTRAINT "proposals_signed_check" CHECK ("proposals"."status" <> 'signed' OR ("proposals"."signed_at" IS NOT NULL AND "proposals"."accepted_option_id" IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE "proposal_options" ADD CONSTRAINT "proposal_options_proposal_fk" FOREIGN KEY ("company_id","proposal_id") REFERENCES "public"."proposals"("company_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proposals" ADD CONSTRAINT "proposals_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proposals" ADD CONSTRAINT "proposals_revision_of_proposals_id_fk" FOREIGN KEY ("revision_of") REFERENCES "public"."proposals"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proposals" ADD CONSTRAINT "proposals_project_fk" FOREIGN KEY ("company_id","project_id") REFERENCES "public"."projects"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proposals" ADD CONSTRAINT "proposals_customer_fk" FOREIGN KEY ("company_id","customer_id") REFERENCES "public"."customers"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proposals" ADD CONSTRAINT "proposals_document_fk" FOREIGN KEY ("company_id","document_id") REFERENCES "public"."documents"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proposals" ADD CONSTRAINT "proposals_signed_document_fk" FOREIGN KEY ("company_id","signed_document_id") REFERENCES "public"."documents"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "proposal_options_proposal_idx" ON "proposal_options" USING btree ("proposal_id","position");--> statement-breakpoint
CREATE INDEX "proposals_project_idx" ON "proposals" USING btree ("project_id","created_at");