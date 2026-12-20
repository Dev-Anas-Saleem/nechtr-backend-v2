-- Row-level security and grants for design videos and video presenters. The worker writes video
-- results through tenant() transactions too, so RLS applies to it as well.

ALTER TABLE video_presenters ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY video_presenters_tenant ON video_presenters FOR ALL TO nechtr_app
  USING (company_id = app_current_company_id()) WITH CHECK (company_id = app_current_company_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON video_presenters TO nechtr_app, nechtr_system;
--> statement-breakpoint

ALTER TABLE design_videos ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY design_videos_tenant ON design_videos FOR ALL TO nechtr_app
  USING (company_id = app_current_company_id()) WITH CHECK (company_id = app_current_company_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON design_videos TO nechtr_app, nechtr_system;
