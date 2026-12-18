-- Suppliers and their price lists are global, like the catalog: the app role reads, staff edit
-- through the system role.

GRANT SELECT ON suppliers, supplier_items TO nechtr_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON suppliers, supplier_items TO nechtr_system;
--> statement-breakpoint

-- A company's link to a supplier (account, discount, preferred). Unlinking deletes the row (the
-- audit log keeps it).
ALTER TABLE company_suppliers ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY company_suppliers_tenant ON company_suppliers FOR ALL TO nechtr_app
  USING (company_id = app_current_company_id()) WITH CHECK (company_id = app_current_company_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON company_suppliers TO nechtr_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON company_suppliers TO nechtr_system;
