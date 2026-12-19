-- Row-level security and grants for signatures. A signature is evidence: written once, never
-- changed or deleted, so neither role gets UPDATE or DELETE.

ALTER TABLE proposal_signatures ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY proposal_signatures_tenant ON proposal_signatures FOR ALL TO nechtr_app
  USING (company_id = app_current_company_id()) WITH CHECK (company_id = app_current_company_id());
--> statement-breakpoint
GRANT SELECT, INSERT ON proposal_signatures TO nechtr_app, nechtr_system;
