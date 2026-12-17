-- Row-level security and grants for fixture_placements. Placements are deleted for real (the
-- audit log keeps what was removed), so the app role gets DELETE here.

ALTER TABLE fixture_placements ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY fixture_placements_tenant ON fixture_placements FOR ALL TO nechtr_app
  USING (company_id = app_current_company_id()) WITH CHECK (company_id = app_current_company_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON fixture_placements TO nechtr_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON fixture_placements TO nechtr_system;
