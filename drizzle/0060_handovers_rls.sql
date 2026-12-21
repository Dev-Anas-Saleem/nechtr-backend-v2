-- Row-level security and grants for handovers: the handover, the aiming log, the punch list and
-- the client's sign-off. Sign-offs are evidence: the app can add one, never change or delete it.

ALTER TABLE handovers ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY handovers_tenant ON handovers FOR ALL TO nechtr_app
  USING (company_id = app_current_company_id()) WITH CHECK (company_id = app_current_company_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON handovers TO nechtr_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON handovers TO nechtr_system;
--> statement-breakpoint

ALTER TABLE fixture_aiming ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY fixture_aiming_tenant ON fixture_aiming FOR ALL TO nechtr_app
  USING (company_id = app_current_company_id()) WITH CHECK (company_id = app_current_company_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON fixture_aiming TO nechtr_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON fixture_aiming TO nechtr_system;
--> statement-breakpoint

ALTER TABLE punch_items ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY punch_items_tenant ON punch_items FOR ALL TO nechtr_app
  USING (company_id = app_current_company_id()) WITH CHECK (company_id = app_current_company_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON punch_items TO nechtr_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON punch_items TO nechtr_system;
--> statement-breakpoint

ALTER TABLE handover_signoffs ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY handover_signoffs_tenant ON handover_signoffs FOR ALL TO nechtr_app
  USING (company_id = app_current_company_id()) WITH CHECK (company_id = app_current_company_id());
--> statement-breakpoint
GRANT SELECT, INSERT ON handover_signoffs TO nechtr_app;
--> statement-breakpoint
GRANT SELECT ON handover_signoffs TO nechtr_system;
