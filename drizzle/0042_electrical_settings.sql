ALTER TABLE "company_settings" ADD COLUMN "min_fixture_voltage" numeric(4, 2) DEFAULT 10 NOT NULL;--> statement-breakpoint
ALTER TABLE "company_settings" ADD COLUMN "max_fixture_voltage" numeric(4, 2) DEFAULT 15 NOT NULL;--> statement-breakpoint
ALTER TABLE "company_settings" ADD COLUMN "transformer_max_load_percent" integer DEFAULT 80 NOT NULL;--> statement-breakpoint
ALTER TABLE "company_settings" ADD CONSTRAINT "company_settings_electrical_check" CHECK ("company_settings"."min_fixture_voltage" BETWEEN 1 AND 30 AND "company_settings"."max_fixture_voltage" BETWEEN 1 AND 30
        AND "company_settings"."min_fixture_voltage" < "company_settings"."max_fixture_voltage"
        AND "company_settings"."transformer_max_load_percent" BETWEEN 10 AND 100);