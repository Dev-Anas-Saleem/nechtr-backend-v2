-- Row-level security and grants for renders. The worker writes results through tenant()
-- transactions too, so RLS applies to it as well.

ALTER TABLE renders ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY renders_tenant ON renders FOR ALL TO nechtr_app
  USING (company_id = app_current_company_id()) WITH CHECK (company_id = app_current_company_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON renders TO nechtr_app, nechtr_system;
