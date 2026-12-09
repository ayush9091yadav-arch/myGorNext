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

-- Connection caps (security audit 05-12, M2). Postgres max_connections = 100 (3 reserved for
-- superusers). One runaway role must not starve the others, so each login role has its own cap,
-- re-asserted on every run like the attributes above (docs/connection-pooler.md "Sizing"):
--   portal_api    55  PgBouncer max_db_connections 50 is shared with portal_auth; 5 spare for a
--                     reserve-pool burst (reserve_pool_size 5).
--   portal_auth   60  the same pooled share (<= 50) plus one direct LISTEN session per API
--                     replica (4 today) with room to scale replicas.
--   portal_sync   15  worker: main pool 6 (Ruling 549) + OTP pool 2 + LISTEN 1 + admin CLI / one-off tools.
--   portal_owner   5  migrations and the admin CLI, occasional.
--   portal_pooler  3  PgBouncer's auth_query lookups only.
ALTER ROLE portal_api    CONNECTION LIMIT 55;
ALTER ROLE portal_auth   CONNECTION LIMIT 60;
ALTER ROLE portal_sync   CONNECTION LIMIT 15;
ALTER ROLE portal_owner  CONNECTION LIMIT 5;
ALTER ROLE portal_pooler CONNECTION LIMIT 3;

-- Time caps for the two back-end roles (audit L6). Generous: the longest worker statements
-- are catalogue and account refreshes, which run well under a minute today; migrations by
-- portal_owner may build indexes. A forgotten open transaction still cannot pin a connection
-- (and its locks / vacuum horizon) forever.
ALTER ROLE portal_sync  SET statement_timeout = '10min';
ALTER ROLE portal_sync  SET idle_in_transaction_session_timeout = '5min';
ALTER ROLE portal_owner SET statement_timeout = '30min';
ALTER ROLE portal_owner SET idle_in_transaction_session_timeout = '5min';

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
