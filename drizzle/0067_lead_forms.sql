ALTER TABLE "lead_sources" ADD COLUMN "form_settings" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "page_url" text;