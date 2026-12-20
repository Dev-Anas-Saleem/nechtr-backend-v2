-- Row-level security and grants for the lighting plan and everything drawn on it.

ALTER TABLE lighting_plans ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY lighting_plans_tenant ON lighting_plans FOR ALL TO nechtr_app
  USING (company_id = app_current_company_id()) WITH CHECK (company_id = app_current_company_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON lighting_plans TO nechtr_app, nechtr_system;
--> statement-breakpoint

ALTER TABLE plan_zones ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY plan_zones_tenant ON plan_zones FOR ALL TO nechtr_app
  USING (company_id = app_current_company_id()) WITH CHECK (company_id = app_current_company_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON plan_zones TO nechtr_app, nechtr_system;
--> statement-breakpoint

ALTER TABLE plan_markers ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY plan_markers_tenant ON plan_markers FOR ALL TO nechtr_app
  USING (company_id = app_current_company_id()) WITH CHECK (company_id = app_current_company_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON plan_markers TO nechtr_app, nechtr_system;
--> statement-breakpoint

ALTER TABLE plan_fixtures ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY plan_fixtures_tenant ON plan_fixtures FOR ALL TO nechtr_app
  USING (company_id = app_current_company_id()) WITH CHECK (company_id = app_current_company_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON plan_fixtures TO nechtr_app, nechtr_system;
--> statement-breakpoint

ALTER TABLE plan_fixture_placements ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY plan_fixture_placements_tenant ON plan_fixture_placements FOR ALL TO nechtr_app
  USING (company_id = app_current_company_id()) WITH CHECK (company_id = app_current_company_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON plan_fixture_placements TO nechtr_app, nechtr_system;
--> statement-breakpoint

ALTER TABLE plan_wire_runs ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY plan_wire_runs_tenant ON plan_wire_runs FOR ALL TO nechtr_app
  USING (company_id = app_current_company_id()) WITH CHECK (company_id = app_current_company_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON plan_wire_runs TO nechtr_app, nechtr_system;
--> statement-breakpoint

ALTER TABLE plan_run_fixtures ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY plan_run_fixtures_tenant ON plan_run_fixtures FOR ALL TO nechtr_app
  USING (company_id = app_current_company_id()) WITH CHECK (company_id = app_current_company_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON plan_run_fixtures TO nechtr_app, nechtr_system;
