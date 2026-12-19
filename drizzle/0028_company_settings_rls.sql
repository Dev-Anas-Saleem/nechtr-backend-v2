-- Row-level security and grants for company settings. One row per company, never deleted.

ALTER TABLE company_settings ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY company_settings_tenant ON company_settings FOR ALL TO nechtr_app
  USING (company_id = app_current_company_id()) WITH CHECK (company_id = app_current_company_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON company_settings TO nechtr_app, nechtr_system;
