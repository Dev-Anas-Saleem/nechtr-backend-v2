CREATE TABLE "company_settings" (
	"company_id" uuid PRIMARY KEY NOT NULL,
	"currency" text DEFAULT 'USD' NOT NULL,
	"timezone" text DEFAULT 'America/Chicago' NOT NULL,
	"labor_rate_cents" integer DEFAULT 0 NOT NULL,
	"markup_percent" numeric(6, 2) DEFAULT 0 NOT NULL,
	"tax_rate_percent" numeric(6, 3) DEFAULT 0 NOT NULL,
	"tax_labor" boolean DEFAULT false NOT NULL,
	"deposit_percent" numeric(5, 2) DEFAULT 0 NOT NULL,
	"proposal_valid_days" integer DEFAULT 30 NOT NULL,
	"proposal_terms" text,
	"warranty_terms" text,
	"business_hours" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"contact_email" text,
	"contact_phone" text,
	"website" text,
	"address" text,
	"logo_storage_key" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "company_settings_currency_check" CHECK ("company_settings"."currency" ~ '^[A-Z]{3}$'),
	CONSTRAINT "company_settings_amounts_check" CHECK ("company_settings"."labor_rate_cents" >= 0 AND "company_settings"."markup_percent" >= 0
        AND "company_settings"."tax_rate_percent" BETWEEN 0 AND 100 AND "company_settings"."deposit_percent" BETWEEN 0 AND 100
        AND "company_settings"."proposal_valid_days" BETWEEN 1 AND 365)
);
--> statement-breakpoint
ALTER TABLE "company_settings" ADD CONSTRAINT "company_settings_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;