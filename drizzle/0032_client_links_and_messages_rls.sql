-- Row-level security and grants for client links and messages. Neither is ever deleted: a link
-- is revoked, a message is history. Public link views resolve the company with the system role,
-- then work inside it.

ALTER TABLE client_links ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY client_links_tenant ON client_links FOR ALL TO nechtr_app
  USING (company_id = app_current_company_id()) WITH CHECK (company_id = app_current_company_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON client_links TO nechtr_app, nechtr_system;
--> statement-breakpoint

ALTER TABLE messages ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY messages_tenant ON messages FOR ALL TO nechtr_app
  USING (company_id = app_current_company_id()) WITH CHECK (company_id = app_current_company_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON messages TO nechtr_app, nechtr_system;
