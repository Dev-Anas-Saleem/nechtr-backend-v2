-- Row-level security and grants for BOMs and their lines. Both are deleted for real (the audit log
-- keeps what was removed); deleting a BOM cascades to its lines.

ALTER TABLE boms ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY boms_tenant ON boms FOR ALL TO nechtr_app
  USING (company_id = app_current_company_id()) WITH CHECK (company_id = app_current_company_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON boms TO nechtr_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON boms TO nechtr_system;
--> statement-breakpoint

ALTER TABLE bom_lines ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY bom_lines_tenant ON bom_lines FOR ALL TO nechtr_app
  USING (company_id = app_current_company_id()) WITH CHECK (company_id = app_current_company_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON bom_lines TO nechtr_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON bom_lines TO nechtr_system;
