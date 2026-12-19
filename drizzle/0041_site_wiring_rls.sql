-- Row-level security and grants for transformers, wire runs and the fixtures on each run.

ALTER TABLE site_transformers ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY site_transformers_tenant ON site_transformers FOR ALL TO nechtr_app
  USING (company_id = app_current_company_id()) WITH CHECK (company_id = app_current_company_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON site_transformers TO nechtr_app, nechtr_system;
--> statement-breakpoint

ALTER TABLE site_wire_runs ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY site_wire_runs_tenant ON site_wire_runs FOR ALL TO nechtr_app
  USING (company_id = app_current_company_id()) WITH CHECK (company_id = app_current_company_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON site_wire_runs TO nechtr_app, nechtr_system;
--> statement-breakpoint

ALTER TABLE site_wire_run_fixtures ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY site_wire_run_fixtures_tenant ON site_wire_run_fixtures FOR ALL TO nechtr_app
  USING (company_id = app_current_company_id()) WITH CHECK (company_id = app_current_company_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON site_wire_run_fixtures TO nechtr_app, nechtr_system;
