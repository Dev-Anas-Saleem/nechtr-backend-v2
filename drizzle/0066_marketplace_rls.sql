-- Row-level security and grants for marketplace carts. The offers in them (suppliers and
-- supplier_items) stay global and read-only for the app role. A checkout or a removed item deletes
-- cart lines (the audit log keeps them); the cart itself is kept and reused.

ALTER TABLE marketplace_carts ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY marketplace_carts_tenant ON marketplace_carts FOR ALL TO nechtr_app
  USING (company_id = app_current_company_id()) WITH CHECK (company_id = app_current_company_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON marketplace_carts TO nechtr_app;
--> statement-breakpoint
GRANT SELECT ON marketplace_carts TO nechtr_system;
--> statement-breakpoint

ALTER TABLE marketplace_cart_lines ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY marketplace_cart_lines_tenant ON marketplace_cart_lines FOR ALL TO nechtr_app
  USING (company_id = app_current_company_id()) WITH CHECK (company_id = app_current_company_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON marketplace_cart_lines TO nechtr_app;
--> statement-breakpoint
GRANT SELECT ON marketplace_cart_lines TO nechtr_system;
