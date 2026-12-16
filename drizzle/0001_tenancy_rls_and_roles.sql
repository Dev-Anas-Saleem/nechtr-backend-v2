-- Tenancy groundwork: database roles, row-level security and the append-only audit log.
-- See docs/architecture/tenancy-and-rls.md.
--
-- Roles (cluster-wide, created here without LOGIN if missing; environments give them LOGIN and a
-- password out of band, see scripts/db/roles.sql):
--   nechtr_app     used by the API for requests. Subject to RLS on every tenant table.
--   nechtr_system  used by the worker relay and sweeper and by admin routes. BYPASSRLS.
-- The migration owner (the role that runs this file) owns all tables.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'nechtr_app') THEN
    CREATE ROLE nechtr_app NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'nechtr_system') THEN
    CREATE ROLE nechtr_system NOLOGIN BYPASSRLS;
  END IF;
END
$$;
--> statement-breakpoint
GRANT USAGE ON SCHEMA public TO nechtr_app, nechtr_system;
--> statement-breakpoint

-- Session settings the API sets per transaction with set_config(..., true).
CREATE FUNCTION app_current_company_id() RETURNS uuid
  LANGUAGE sql STABLE
  AS $$ SELECT nullif(current_setting('app.company_id', true), '')::uuid $$;
--> statement-breakpoint
CREATE FUNCTION app_current_user_id() RETURNS uuid
  LANGUAGE sql STABLE
  AS $$ SELECT nullif(current_setting('app.user_id', true), '')::uuid $$;
--> statement-breakpoint

-- Membership lookup used inside policies. SECURITY DEFINER so policies on companies and users
-- can consult memberships without recursing into the memberships policy.
CREATE FUNCTION app_user_company_ids() RETURNS SETOF uuid
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
  AS $$
    SELECT company_id FROM company_memberships
    WHERE user_id = app_current_user_id() AND status = 'active'
  $$;
--> statement-breakpoint
CREATE FUNCTION app_company_user_ids() RETURNS SETOF uuid
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
  AS $$
    SELECT user_id FROM company_memberships
    WHERE company_id = app_current_company_id() AND status <> 'removed'
  $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app_user_company_ids(), app_company_user_ids() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app_current_company_id(), app_current_user_id(),
  app_user_company_ids(), app_company_user_ids() TO nechtr_app, nechtr_system;
--> statement-breakpoint

-- users: a user sees themself and the members of the current company.
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY users_visible ON users FOR SELECT TO nechtr_app
  USING (id = app_current_user_id() OR id IN (SELECT app_company_user_ids()));
--> statement-breakpoint
CREATE POLICY users_update_self ON users FOR UPDATE TO nechtr_app
  USING (id = app_current_user_id()) WITH CHECK (id = app_current_user_id());
--> statement-breakpoint
GRANT SELECT, UPDATE (display_name, email, updated_at) ON users TO nechtr_app;
--> statement-breakpoint

-- companies: the current company, plus read access to every company the user belongs to
-- (so the app can list "my companies").
ALTER TABLE companies ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY companies_select ON companies FOR SELECT TO nechtr_app
  USING (id = app_current_company_id() OR id IN (SELECT app_user_company_ids()));
--> statement-breakpoint
CREATE POLICY companies_write ON companies FOR INSERT TO nechtr_app
  WITH CHECK (id = app_current_company_id());
--> statement-breakpoint
CREATE POLICY companies_update ON companies FOR UPDATE TO nechtr_app
  USING (id = app_current_company_id()) WITH CHECK (id = app_current_company_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON companies TO nechtr_app;
--> statement-breakpoint

-- company_memberships: rows of the current company, plus the user's own memberships.
ALTER TABLE company_memberships ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY memberships_select ON company_memberships FOR SELECT TO nechtr_app
  USING (company_id = app_current_company_id() OR user_id = app_current_user_id());
--> statement-breakpoint
CREATE POLICY memberships_insert ON company_memberships FOR INSERT TO nechtr_app
  WITH CHECK (company_id = app_current_company_id());
--> statement-breakpoint
CREATE POLICY memberships_update ON company_memberships FOR UPDATE TO nechtr_app
  USING (company_id = app_current_company_id()) WITH CHECK (company_id = app_current_company_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON company_memberships TO nechtr_app;
--> statement-breakpoint

-- jobs
ALTER TABLE jobs ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY jobs_tenant ON jobs FOR ALL TO nechtr_app
  USING (company_id = app_current_company_id()) WITH CHECK (company_id = app_current_company_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON jobs TO nechtr_app;
--> statement-breakpoint

-- outbox: the app only appends; the worker relay (system role) reads and marks rows.
ALTER TABLE outbox ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY outbox_insert ON outbox FOR INSERT TO nechtr_app
  WITH CHECK (company_id = app_current_company_id());
--> statement-breakpoint
GRANT INSERT ON outbox TO nechtr_app;
--> statement-breakpoint

-- audit_events: append-only. Nobody but the owner can UPDATE or DELETE.
CREATE TABLE audit_events_default PARTITION OF audit_events DEFAULT;
--> statement-breakpoint
ALTER TABLE audit_events ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY audit_select ON audit_events FOR SELECT TO nechtr_app
  USING (company_id = app_current_company_id());
--> statement-breakpoint
CREATE POLICY audit_insert ON audit_events FOR INSERT TO nechtr_app
  WITH CHECK (company_id = app_current_company_id());
--> statement-breakpoint
GRANT SELECT, INSERT ON audit_events TO nechtr_app;
--> statement-breakpoint

-- Creates monthly audit partitions from this month to `months_ahead` months ahead. Called by the
-- worker at start-up and daily. Rows already in the default partition for a month would block
-- that month's partition; creating months ahead of time avoids it.
CREATE FUNCTION ensure_audit_partitions(months_ahead integer DEFAULT 2) RETURNS void
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
  AS $$
  DECLARE
    month_start date;
    partition_name text;
  BEGIN
    FOR i IN 0..months_ahead LOOP
      month_start := (date_trunc('month', now()) + make_interval(months => i))::date;
      partition_name := format('audit_events_%s', to_char(month_start, 'YYYY_MM'));
      IF to_regclass(partition_name) IS NULL THEN
        EXECUTE format(
          'CREATE TABLE %I PARTITION OF audit_events FOR VALUES FROM (%L) TO (%L)',
          partition_name, month_start, (month_start + interval '1 month')::date
        );
      END IF;
    END LOOP;
  END
  $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION ensure_audit_partitions(integer) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION ensure_audit_partitions(integer) TO nechtr_system;
--> statement-breakpoint
SELECT ensure_audit_partitions(2);
--> statement-breakpoint

-- System role: cross-company access for the relay, sweeper and admin routes. Still no UPDATE or
-- DELETE on the audit log.
GRANT SELECT, INSERT, UPDATE ON users, companies, company_memberships, jobs, outbox TO nechtr_system;
--> statement-breakpoint
GRANT SELECT, INSERT ON audit_events TO nechtr_system;
