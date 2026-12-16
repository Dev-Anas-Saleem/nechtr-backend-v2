-- Row-level security and grants for projects and scenes. See docs/architecture/tenancy-and-rls.md.
-- Deletes are soft (deleted_at), so neither role gets DELETE.

ALTER TABLE projects ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY projects_tenant ON projects FOR ALL TO nechtr_app
  USING (company_id = app_current_company_id()) WITH CHECK (company_id = app_current_company_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON projects TO nechtr_app, nechtr_system;
--> statement-breakpoint

ALTER TABLE scenes ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY scenes_tenant ON scenes FOR ALL TO nechtr_app
  USING (company_id = app_current_company_id()) WITH CHECK (company_id = app_current_company_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON scenes TO nechtr_app, nechtr_system;
