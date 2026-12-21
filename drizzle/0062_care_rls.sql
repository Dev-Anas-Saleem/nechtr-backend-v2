-- Row-level security and grants for client care: the installed asset register, warranty claims,
-- service plans and agreements, service visits and their work log, and the reminder ledger.
-- Reminders are written by the worker's scan (system role); the app can only read them.

ALTER TABLE installed_assets ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY installed_assets_tenant ON installed_assets FOR ALL TO nechtr_app
  USING (company_id = app_current_company_id()) WITH CHECK (company_id = app_current_company_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON installed_assets TO nechtr_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON installed_assets TO nechtr_system;
--> statement-breakpoint

ALTER TABLE warranty_claims ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY warranty_claims_tenant ON warranty_claims FOR ALL TO nechtr_app
  USING (company_id = app_current_company_id()) WITH CHECK (company_id = app_current_company_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON warranty_claims TO nechtr_app;
--> statement-breakpoint
GRANT SELECT ON warranty_claims TO nechtr_system;
--> statement-breakpoint

ALTER TABLE service_plans ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY service_plans_tenant ON service_plans FOR ALL TO nechtr_app
  USING (company_id = app_current_company_id()) WITH CHECK (company_id = app_current_company_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON service_plans TO nechtr_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON service_plans TO nechtr_system;
--> statement-breakpoint

ALTER TABLE service_agreements ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY service_agreements_tenant ON service_agreements FOR ALL TO nechtr_app
  USING (company_id = app_current_company_id()) WITH CHECK (company_id = app_current_company_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON service_agreements TO nechtr_app;
--> statement-breakpoint
GRANT SELECT, UPDATE ON service_agreements TO nechtr_system;
--> statement-breakpoint

ALTER TABLE service_visits ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY service_visits_tenant ON service_visits FOR ALL TO nechtr_app
  USING (company_id = app_current_company_id()) WITH CHECK (company_id = app_current_company_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON service_visits TO nechtr_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON service_visits TO nechtr_system;
--> statement-breakpoint

ALTER TABLE service_visit_items ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY service_visit_items_tenant ON service_visit_items FOR ALL TO nechtr_app
  USING (company_id = app_current_company_id()) WITH CHECK (company_id = app_current_company_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON service_visit_items TO nechtr_app;
--> statement-breakpoint
GRANT SELECT ON service_visit_items TO nechtr_system;
--> statement-breakpoint

ALTER TABLE care_reminders ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY care_reminders_tenant ON care_reminders FOR SELECT TO nechtr_app
  USING (company_id = app_current_company_id());
--> statement-breakpoint
GRANT SELECT ON care_reminders TO nechtr_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON care_reminders TO nechtr_system;
