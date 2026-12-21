-- Row-level security and grants for billing, and the starting plans. Plans are platform data:
-- every company reads them, only Nechtr staff (system role) change them. Prices and limits are
-- placeholders until Nechtr settles its pricing; staff change them in the admin app.

GRANT SELECT ON plans TO nechtr_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON plans TO nechtr_system;
--> statement-breakpoint

ALTER TABLE company_subscriptions ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY company_subscriptions_tenant ON company_subscriptions FOR ALL TO nechtr_app
  USING (company_id = app_current_company_id()) WITH CHECK (company_id = app_current_company_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON company_subscriptions TO nechtr_app, nechtr_system;
--> statement-breakpoint

ALTER TABLE usage_counters ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY usage_counters_tenant ON usage_counters FOR ALL TO nechtr_app
  USING (company_id = app_current_company_id()) WITH CHECK (company_id = app_current_company_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON usage_counters TO nechtr_app, nechtr_system;
--> statement-breakpoint

ALTER TABLE stripe_events ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY stripe_events_tenant ON stripe_events FOR ALL TO nechtr_app
  USING (company_id = app_current_company_id()) WITH CHECK (company_id = app_current_company_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON stripe_events TO nechtr_app, nechtr_system;
--> statement-breakpoint

INSERT INTO plans (id, code, name, description, monthly_price_cents, limits, position) VALUES
  ('01950000-0000-7000-8000-000000000001', 'starter', 'Starter',
   'One crew: renders, proposals and payments for a small team.', 9900,
   '{"seats": 3, "rendersPerMonth": 100, "videosPerMonth": 10}', 1),
  ('01950000-0000-7000-8000-000000000002', 'pro', 'Pro',
   'A growing company: more renders, design videos and team members.', 24900,
   '{"seats": 10, "rendersPerMonth": 500, "videosPerMonth": 50}', 2),
  ('01950000-0000-7000-8000-000000000003', 'business', 'Business',
   'Several crews and offices, no monthly limits.', 49900,
   '{"seats": null, "rendersPerMonth": null, "videosPerMonth": null}', 3)
ON CONFLICT (code) DO NOTHING;
