-- The four myGroNext database roles. Idempotent. No passwords here:
-- migrate() sets them from env (PORTAL_*_PASSWORD) with ALTER ROLE.
-- All four are LOGIN roles; which host may use which role is pg_hba at deploy time.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'portal_owner') THEN
    CREATE ROLE portal_owner LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'portal_api') THEN
    CREATE ROLE portal_api LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'portal_auth') THEN
    CREATE ROLE portal_auth LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'portal_sync') THEN
    CREATE ROLE portal_sync LOGIN NOSUPERUSER BYPASSRLS NOCREATEDB NOCREATEROLE;
  END IF;
END
$$;

-- Re-assert the attributes so reruns repair drift.
ALTER ROLE portal_owner LOGIN NOSUPERUSER NOBYPASSRLS;
ALTER ROLE portal_api   LOGIN NOSUPERUSER NOBYPASSRLS;
ALTER ROLE portal_auth  LOGIN NOSUPERUSER NOBYPASSRLS;
ALTER ROLE portal_sync  LOGIN NOSUPERUSER BYPASSRLS;

ALTER ROLE portal_api SET statement_timeout = '5s';

-- The owner creates schemas/tables in this database (later files run as portal_owner).
DO $$
BEGIN
  EXECUTE format('GRANT CREATE, CONNECT ON DATABASE %I TO portal_owner', current_database());
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO portal_api, portal_auth, portal_sync', current_database());
END
$$;
GRANT USAGE, CREATE ON SCHEMA public TO portal_owner;
