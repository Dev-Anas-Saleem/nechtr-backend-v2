-- Row-level security and grants for install jobs: checklist templates, jobs, crew, checklist items,
-- photos, materials used and as-built changes. Install jobs are cancelled, not deleted.

ALTER TABLE checklist_templates ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY checklist_templates_tenant ON checklist_templates FOR ALL TO nechtr_app
  USING (company_id = app_current_company_id()) WITH CHECK (company_id = app_current_company_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON checklist_templates TO nechtr_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON checklist_templates TO nechtr_system;
--> statement-breakpoint

ALTER TABLE install_jobs ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY install_jobs_tenant ON install_jobs FOR ALL TO nechtr_app
  USING (company_id = app_current_company_id()) WITH CHECK (company_id = app_current_company_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON install_jobs TO nechtr_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON install_jobs TO nechtr_system;
--> statement-breakpoint

ALTER TABLE install_crew ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY install_crew_tenant ON install_crew FOR ALL TO nechtr_app
  USING (company_id = app_current_company_id()) WITH CHECK (company_id = app_current_company_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON install_crew TO nechtr_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON install_crew TO nechtr_system;
--> statement-breakpoint

ALTER TABLE install_checklist_items ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY install_checklist_items_tenant ON install_checklist_items FOR ALL TO nechtr_app
  USING (company_id = app_current_company_id()) WITH CHECK (company_id = app_current_company_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON install_checklist_items TO nechtr_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON install_checklist_items TO nechtr_system;
--> statement-breakpoint

ALTER TABLE install_photos ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY install_photos_tenant ON install_photos FOR ALL TO nechtr_app
  USING (company_id = app_current_company_id()) WITH CHECK (company_id = app_current_company_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON install_photos TO nechtr_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON install_photos TO nechtr_system;
--> statement-breakpoint

ALTER TABLE install_materials ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY install_materials_tenant ON install_materials FOR ALL TO nechtr_app
  USING (company_id = app_current_company_id()) WITH CHECK (company_id = app_current_company_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON install_materials TO nechtr_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON install_materials TO nechtr_system;
--> statement-breakpoint

ALTER TABLE as_built_changes ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY as_built_changes_tenant ON as_built_changes FOR ALL TO nechtr_app
  USING (company_id = app_current_company_id()) WITH CHECK (company_id = app_current_company_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON as_built_changes TO nechtr_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON as_built_changes TO nechtr_system;
