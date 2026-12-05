-- The five myGroNext database roles (portal_pooler: PgBouncer's auth_query login only). Re-run by bootstrap() on every deploy (not recorded
-- in schema_migrations), so it must stay idempotent and it repairs drift.
-- No passwords here: bootstrap() sets them afterwards as SCRAM verifiers computed in Node.
-- All four are LOGIN roles; which host may use which role is pg_hba at deploy time.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'portal_owner') THEN
    CREATE ROLE portal_owner LOGIN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'portal_api') THEN
    CREATE ROLE portal_api LOGIN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'portal_auth') THEN
    CREATE ROLE portal_auth LOGIN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'portal_sync') THEN
    CREATE ROLE portal_sync LOGIN;
  END IF;
  -- PgBouncer looks up the portal_api/portal_auth SCRAM verifiers through this role (sql/001).
  -- bootstrap() gives it LOGIN only when PORTAL_POOLER_PASSWORD is set.
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'portal_pooler') THEN
    CREATE ROLE portal_pooler NOLOGIN;
  END IF;
END
$$;

-- Re-assert every attribute so a rerun repairs drift. BYPASSRLS only on portal_sync.
ALTER ROLE portal_owner LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
ALTER ROLE portal_api   LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
ALTER ROLE portal_auth  LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
ALTER ROLE portal_sync  LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION BYPASSRLS;
ALTER ROLE portal_pooler NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;

ALTER ROLE portal_api  SET statement_timeout = '5s';
-- A stuck transaction must not hold an api connection (and its RLS key) open.
ALTER ROLE portal_api  SET idle_in_transaction_session_timeout = '10s';
ALTER ROLE portal_auth SET statement_timeout = '5s';
-- Security review 30-11: the same for portal_auth (sessions, codes, devices).
ALTER ROLE portal_auth SET idle_in_transaction_session_timeout = '10s';
-- The lookup is one indexed catalogue read.
ALTER ROLE portal_pooler SET statement_timeout = '2s';

-- Database privileges: nobody gets CONNECT/TEMP through PUBLIC.
-- TEMP only for portal_owner and portal_sync, never for api/auth.
DO $$
BEGIN
  EXECUTE format('REVOKE ALL ON DATABASE %I FROM PUBLIC', current_database());
  EXECUTE format('REVOKE ALL ON DATABASE %I FROM portal_owner, portal_api, portal_auth, portal_sync, portal_pooler', current_database());
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO portal_owner, portal_api, portal_auth, portal_sync, portal_pooler', current_database());
  EXECUTE format('GRANT CREATE, TEMP ON DATABASE %I TO portal_owner', current_database());
  EXECUTE format('GRANT TEMP ON DATABASE %I TO portal_sync', current_database());
END
$$;
GRANT USAGE, CREATE ON SCHEMA public TO portal_owner;

-- Nobody but the owner creates objects in public (already the default on PG15+; repairs drift).
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
