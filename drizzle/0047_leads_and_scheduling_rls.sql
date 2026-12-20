-- Row-level security and grants for leads, their sources, appointments and calendar feeds.

ALTER TABLE lead_sources ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY lead_sources_tenant ON lead_sources FOR ALL TO nechtr_app
  USING (company_id = app_current_company_id()) WITH CHECK (company_id = app_current_company_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON lead_sources TO nechtr_app, nechtr_system;
--> statement-breakpoint

ALTER TABLE leads ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY leads_tenant ON leads FOR ALL TO nechtr_app
  USING (company_id = app_current_company_id()) WITH CHECK (company_id = app_current_company_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON leads TO nechtr_app, nechtr_system;
--> statement-breakpoint

ALTER TABLE appointments ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY appointments_tenant ON appointments FOR ALL TO nechtr_app
  USING (company_id = app_current_company_id()) WITH CHECK (company_id = app_current_company_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON appointments TO nechtr_app, nechtr_system;
--> statement-breakpoint

ALTER TABLE appointment_assignees ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY appointment_assignees_tenant ON appointment_assignees FOR ALL TO nechtr_app
  USING (company_id = app_current_company_id()) WITH CHECK (company_id = app_current_company_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON appointment_assignees TO nechtr_app, nechtr_system;
--> statement-breakpoint

ALTER TABLE calendar_feeds ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY calendar_feeds_tenant ON calendar_feeds FOR ALL TO nechtr_app
  USING (company_id = app_current_company_id()) WITH CHECK (company_id = app_current_company_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON calendar_feeds TO nechtr_app, nechtr_system;
