-- Row-level security and grants for media_assets. Deletes are soft (deleted_at).

ALTER TABLE media_assets ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY media_assets_tenant ON media_assets FOR ALL TO nechtr_app
  USING (company_id = app_current_company_id()) WITH CHECK (company_id = app_current_company_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON media_assets TO nechtr_app, nechtr_system;
