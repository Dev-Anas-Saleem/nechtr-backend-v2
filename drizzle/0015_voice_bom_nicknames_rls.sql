-- Row-level security and grants for company_nicknames. Nicknames are deleted for real (the audit
-- log keeps what was removed), so the app role gets DELETE.

ALTER TABLE company_nicknames ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY company_nicknames_tenant ON company_nicknames FOR ALL TO nechtr_app
  USING (company_id = app_current_company_id()) WITH CHECK (company_id = app_current_company_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON company_nicknames TO nechtr_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON company_nicknames TO nechtr_system;
