-- Row-level security and grants for customers and properties. See
-- docs/architecture/tenancy-and-rls.md. Deletes are soft (deleted_at), so neither role gets DELETE.

ALTER TABLE customers ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY customers_tenant ON customers FOR ALL TO nechtr_app
  USING (company_id = app_current_company_id()) WITH CHECK (company_id = app_current_company_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON customers TO nechtr_app, nechtr_system;
--> statement-breakpoint

ALTER TABLE properties ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY properties_tenant ON properties FOR ALL TO nechtr_app
  USING (company_id = app_current_company_id()) WITH CHECK (company_id = app_current_company_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON properties TO nechtr_app, nechtr_system;
