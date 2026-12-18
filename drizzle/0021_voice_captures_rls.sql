-- Row-level security and grants for voice_captures. Deleted with their BOM (cascade), so the app
-- role gets DELETE.

ALTER TABLE voice_captures ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY voice_captures_tenant ON voice_captures FOR ALL TO nechtr_app
  USING (company_id = app_current_company_id()) WITH CHECK (company_id = app_current_company_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON voice_captures TO nechtr_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON voice_captures TO nechtr_system;
