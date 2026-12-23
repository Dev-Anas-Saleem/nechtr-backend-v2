-- ai_permissions belong to a person, not a company, so there is no company_id. A request reads its
-- user's own rows and those of the current company's members (whose avatar is about to speak, or
-- whose job the worker is running). Only the system role writes, together with the audit event.
ALTER TABLE ai_permissions ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY ai_permissions_select ON ai_permissions FOR SELECT TO nechtr_app
  USING (
    user_id = app_current_user_id()
    OR EXISTS (
      SELECT 1 FROM company_memberships m
      WHERE m.user_id = ai_permissions.user_id AND m.company_id = app_current_company_id()
    )
  );
--> statement-breakpoint
GRANT SELECT ON ai_permissions TO nechtr_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON ai_permissions TO nechtr_system;
