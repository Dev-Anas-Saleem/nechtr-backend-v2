-- Row-level security and grants for smart controls: linked controllers, their zones, schedules
-- and the commands sent to them. Controllers are unlinked, never deleted, so the remote-control
-- history stays with the property. The worker checks status and sends commands (system role);
-- the development seed adds a demo controller with it.

ALTER TABLE lighting_controllers ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY lighting_controllers_tenant ON lighting_controllers FOR ALL TO nechtr_app
  USING (company_id = app_current_company_id()) WITH CHECK (company_id = app_current_company_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON lighting_controllers TO nechtr_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON lighting_controllers TO nechtr_system;
--> statement-breakpoint

ALTER TABLE controller_zones ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY controller_zones_tenant ON controller_zones FOR ALL TO nechtr_app
  USING (company_id = app_current_company_id()) WITH CHECK (company_id = app_current_company_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON controller_zones TO nechtr_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON controller_zones TO nechtr_system;
--> statement-breakpoint

ALTER TABLE controller_schedules ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY controller_schedules_tenant ON controller_schedules FOR ALL TO nechtr_app
  USING (company_id = app_current_company_id()) WITH CHECK (company_id = app_current_company_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON controller_schedules TO nechtr_app;
--> statement-breakpoint
GRANT SELECT ON controller_schedules TO nechtr_system;
--> statement-breakpoint

ALTER TABLE controller_commands ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY controller_commands_tenant ON controller_commands FOR ALL TO nechtr_app
  USING (company_id = app_current_company_id()) WITH CHECK (company_id = app_current_company_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON controller_commands TO nechtr_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON controller_commands TO nechtr_system;
