-- Accessories are global catalog rows like fixtures: the app role reads, staff edit through the
-- system role.

GRANT SELECT ON accessories TO nechtr_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON accessories TO nechtr_system;
--> statement-breakpoint

-- Bundle rules mix Nechtr's defaults (company_id NULL) with each company's own. Every company
-- reads the defaults; a company writes only its own rows. Rules are deleted for real (the audit log
-- keeps what was removed).
ALTER TABLE bundle_rules ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY bundle_rules_read ON bundle_rules FOR SELECT TO nechtr_app
  USING (company_id IS NULL OR company_id = app_current_company_id());
--> statement-breakpoint
CREATE POLICY bundle_rules_tenant ON bundle_rules FOR ALL TO nechtr_app
  USING (company_id = app_current_company_id()) WITH CHECK (company_id = app_current_company_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON bundle_rules TO nechtr_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON bundle_rules TO nechtr_system;
