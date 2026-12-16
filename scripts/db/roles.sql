-- Local development and CI only: give the application roles LOGIN and a password.
-- Production creates these roles with secrets from the secrets store (see docs/operations.md).
-- Idempotent: safe to run more than once, before or after migrations.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'nechtr_app') THEN
    CREATE ROLE nechtr_app LOGIN PASSWORD 'nechtr_app';
  ELSE
    ALTER ROLE nechtr_app LOGIN PASSWORD 'nechtr_app';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'nechtr_system') THEN
    CREATE ROLE nechtr_system LOGIN BYPASSRLS PASSWORD 'nechtr_system';
  ELSE
    ALTER ROLE nechtr_system LOGIN BYPASSRLS PASSWORD 'nechtr_system';
  END IF;
END
$$;
