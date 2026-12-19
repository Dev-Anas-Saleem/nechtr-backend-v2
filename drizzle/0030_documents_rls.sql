-- Row-level security and grants for documents. Rows are never deleted (soft delete), and the
-- stored PDF of a ready document is never replaced.

ALTER TABLE documents ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY documents_tenant ON documents FOR ALL TO nechtr_app
  USING (company_id = app_current_company_id()) WITH CHECK (company_id = app_current_company_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON documents TO nechtr_app, nechtr_system;
