-- Row-level security, grants and the erase function for account deletion, closed companies and
-- content reports. See docs/architecture/account-deletion.md.

-- account_deletions and company_closures are platform data: no policy and no grant for the app
-- role, so a request can never read them, even its own company's.
ALTER TABLE account_deletions ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON account_deletions TO nechtr_system;
--> statement-breakpoint
ALTER TABLE company_closures ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON company_closures TO nechtr_system;
--> statement-breakpoint

-- content_reports: a company's own reports. Staff read across companies with the system role and
-- write inside the report's company.
ALTER TABLE content_reports ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY content_reports_tenant ON content_reports FOR ALL TO nechtr_app
  USING (company_id = app_current_company_id()) WITH CHECK (company_id = app_current_company_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON content_reports TO nechtr_app;
--> statement-breakpoint
GRANT SELECT ON content_reports TO nechtr_system;
--> statement-breakpoint

-- What deleting an account removes, across every company the person was in.
GRANT DELETE ON notifications, marketplace_carts, marketplace_cart_lines TO nechtr_system;
--> statement-breakpoint
GRANT UPDATE ON company_invites TO nechtr_system;
--> statement-breakpoint

-- Erases a closed company: every row of every table with a company_id column, found from the
-- catalog so that a table added later is covered without touching this function. All deletes run
-- as one statement, because foreign keys are only checked when the statement ends, so the order
-- (and any cycle) between tables does not matter. The companies row stays as an empty shell for
-- its closure record.
--
-- The only way to delete tenant data or audit history. SECURITY DEFINER, so no role needs DELETE
-- on those tables, and it refuses a company that is not closed or whose waiting time is not over.
CREATE FUNCTION erase_closed_company(target uuid) RETURNS bigint
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
  AS $$
  DECLARE
    deletes text;
    counts text;
    erased bigint;
  BEGIN
    PERFORM 1
      FROM companies c JOIN company_closures k ON k.company_id = c.id
      WHERE c.id = target AND c.deleted_at IS NOT NULL
        AND k.erased_at IS NULL AND k.erase_after <= now()
      FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'company % is not due to be erased', target;
    END IF;

    SELECT
      string_agg(format('d%s AS (DELETE FROM %I WHERE company_id = $1 RETURNING 1)', n, relname), ', '),
      string_agg(format('(SELECT count(*) FROM d%s)', n), ' + ')
      INTO deletes, counts
      FROM (
        SELECT c.relname, row_number() OVER (ORDER BY c.relname) AS n
        FROM pg_class c
        JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'company_id' AND NOT a.attisdropped
        WHERE c.relnamespace = 'public'::regnamespace
          AND c.relkind IN ('r', 'p') AND NOT c.relispartition
          AND c.relname <> 'company_closures'
      ) tables;

    EXECUTE format('WITH %s SELECT %s', deletes, counts) INTO erased USING target;

    UPDATE companies
      SET name = 'Deleted company', settings = '{}', branding = '{}',
          suspended_reason = NULL, updated_at = now()
      WHERE id = target;
    UPDATE company_closures SET erased_at = now(), last_error = NULL WHERE company_id = target;

    RETURN erased;
  END
  $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION erase_closed_company(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION erase_closed_company(uuid) TO nechtr_system;
