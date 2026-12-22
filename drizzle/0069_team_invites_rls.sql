-- Row-level security and grants for team invites. The invited person is not a member yet, so
-- finding an invite by its link or by their verified email goes through the system role; the rest
-- runs inside the company.

ALTER TABLE company_invites ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY company_invites_tenant ON company_invites FOR ALL TO nechtr_app
  USING (company_id = app_current_company_id()) WITH CHECK (company_id = app_current_company_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON company_invites TO nechtr_app;
--> statement-breakpoint
GRANT SELECT ON company_invites TO nechtr_system;
