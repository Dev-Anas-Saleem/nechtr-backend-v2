-- Row-level security and grants for payment accounts, invoices and payments. Stripe webhooks are
-- applied by the worker in tenant() transactions, so RLS applies to them too. Only draft
-- invoices can be deleted (the service checks); payments are never deleted.

ALTER TABLE payment_accounts ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY payment_accounts_tenant ON payment_accounts FOR ALL TO nechtr_app
  USING (company_id = app_current_company_id()) WITH CHECK (company_id = app_current_company_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON payment_accounts TO nechtr_app, nechtr_system;
--> statement-breakpoint

ALTER TABLE invoices ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY invoices_tenant ON invoices FOR ALL TO nechtr_app
  USING (company_id = app_current_company_id()) WITH CHECK (company_id = app_current_company_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON invoices TO nechtr_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON invoices TO nechtr_system;
--> statement-breakpoint

ALTER TABLE payments ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY payments_tenant ON payments FOR ALL TO nechtr_app
  USING (company_id = app_current_company_id()) WITH CHECK (company_id = app_current_company_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON payments TO nechtr_app, nechtr_system;
