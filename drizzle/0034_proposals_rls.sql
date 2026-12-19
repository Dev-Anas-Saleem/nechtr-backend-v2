-- Row-level security and grants for proposals and their options. Drafts can be deleted (their
-- options go with them); anything sent is kept for good: it is withdrawn, never deleted.

ALTER TABLE proposals ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY proposals_tenant ON proposals FOR ALL TO nechtr_app
  USING (company_id = app_current_company_id()) WITH CHECK (company_id = app_current_company_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON proposals TO nechtr_app, nechtr_system;
--> statement-breakpoint

ALTER TABLE proposal_options ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY proposal_options_tenant ON proposal_options FOR ALL TO nechtr_app
  USING (company_id = app_current_company_id()) WITH CHECK (company_id = app_current_company_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON proposal_options TO nechtr_app, nechtr_system;
