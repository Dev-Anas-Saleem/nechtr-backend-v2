-- The fixture catalog is global: every contractor reads it, only Nechtr staff change it (through
-- /v1/admin routes, which use the system role). No RLS; the app role gets SELECT only.

GRANT SELECT ON fixture_brands, fixtures TO nechtr_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON fixture_brands, fixtures TO nechtr_system;
