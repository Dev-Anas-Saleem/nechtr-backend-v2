-- Row-level security and grants for supplier orders and their lines. Only drafts can be deleted
-- (the service checks); a sent order is cancelled instead and kept.

ALTER TABLE purchase_orders ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY purchase_orders_tenant ON purchase_orders FOR ALL TO nechtr_app
  USING (company_id = app_current_company_id()) WITH CHECK (company_id = app_current_company_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON purchase_orders TO nechtr_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON purchase_orders TO nechtr_system;
--> statement-breakpoint

ALTER TABLE purchase_order_lines ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY purchase_order_lines_tenant ON purchase_order_lines FOR ALL TO nechtr_app
  USING (company_id = app_current_company_id()) WITH CHECK (company_id = app_current_company_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON purchase_order_lines TO nechtr_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON purchase_order_lines TO nechtr_system;
