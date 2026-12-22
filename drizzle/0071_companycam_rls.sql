-- Row-level security and grants for the CompanyCam sync. Connections are kept when a company
-- disconnects (without their tokens); links are deleted when a project is unlinked. The list of
-- photos taken in only grows, so a photo is never imported twice. The system role finds the
-- company behind a webhook and queues the regular check.

ALTER TABLE companycam_connections ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY companycam_connections_tenant ON companycam_connections FOR ALL TO nechtr_app
  USING (company_id = app_current_company_id()) WITH CHECK (company_id = app_current_company_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON companycam_connections TO nechtr_app;
--> statement-breakpoint
GRANT SELECT ON companycam_connections TO nechtr_system;
--> statement-breakpoint

ALTER TABLE companycam_project_links ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY companycam_project_links_tenant ON companycam_project_links FOR ALL TO nechtr_app
  USING (company_id = app_current_company_id()) WITH CHECK (company_id = app_current_company_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON companycam_project_links TO nechtr_app;
--> statement-breakpoint
GRANT SELECT, UPDATE ON companycam_project_links TO nechtr_system;
--> statement-breakpoint

ALTER TABLE companycam_photos ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY companycam_photos_tenant ON companycam_photos FOR ALL TO nechtr_app
  USING (company_id = app_current_company_id()) WITH CHECK (company_id = app_current_company_id());
--> statement-breakpoint
GRANT SELECT, INSERT ON companycam_photos TO nechtr_app;
--> statement-breakpoint
GRANT SELECT ON companycam_photos TO nechtr_system;
