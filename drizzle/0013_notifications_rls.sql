-- notifications: a user sees and marks only their own notifications in the current company.
-- The worker acts for a company with no user (app.user_id empty), so it may read and update
-- every notification of that company, never another company's.

ALTER TABLE notifications ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY notifications_select ON notifications FOR SELECT TO nechtr_app
  USING (
    company_id = app_current_company_id()
    AND (app_current_user_id() IS NULL OR user_id = app_current_user_id())
  );
--> statement-breakpoint
CREATE POLICY notifications_insert ON notifications FOR INSERT TO nechtr_app
  WITH CHECK (company_id = app_current_company_id());
--> statement-breakpoint
CREATE POLICY notifications_update ON notifications FOR UPDATE TO nechtr_app
  USING (
    company_id = app_current_company_id()
    AND (app_current_user_id() IS NULL OR user_id = app_current_user_id())
  )
  WITH CHECK (company_id = app_current_company_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE (read_at, pushed_at) ON notifications TO nechtr_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON notifications TO nechtr_system;
--> statement-breakpoint

-- device_tokens: a user lists and removes their own devices. Registering goes through the system
-- role, because a token moves to whoever signs in on that device next.
ALTER TABLE device_tokens ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY device_tokens_own ON device_tokens FOR ALL TO nechtr_app
  USING (user_id = app_current_user_id()) WITH CHECK (user_id = app_current_user_id());
--> statement-breakpoint
GRANT SELECT, DELETE ON device_tokens TO nechtr_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON device_tokens TO nechtr_system;
