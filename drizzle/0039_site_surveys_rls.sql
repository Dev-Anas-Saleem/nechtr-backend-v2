-- Row-level security and grants for site surveys, their measured areas and power sources.

ALTER TABLE site_surveys ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY site_surveys_tenant ON site_surveys FOR ALL TO nechtr_app
  USING (company_id = app_current_company_id()) WITH CHECK (company_id = app_current_company_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON site_surveys TO nechtr_app, nechtr_system;
--> statement-breakpoint

ALTER TABLE site_survey_areas ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY site_survey_areas_tenant ON site_survey_areas FOR ALL TO nechtr_app
  USING (company_id = app_current_company_id()) WITH CHECK (company_id = app_current_company_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON site_survey_areas TO nechtr_app, nechtr_system;
--> statement-breakpoint

ALTER TABLE site_power_sources ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY site_power_sources_tenant ON site_power_sources FOR ALL TO nechtr_app
  USING (company_id = app_current_company_id()) WITH CHECK (company_id = app_current_company_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON site_power_sources TO nechtr_app, nechtr_system;
