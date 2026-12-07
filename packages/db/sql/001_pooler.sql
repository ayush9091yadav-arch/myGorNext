-- PgBouncer auth_query support (transaction pooling for the API, docs/connection-pooler.md).
-- Run by bootstrap() as the superuser after 000_roles.sql, on every deploy (idempotent).
--
-- PgBouncer logs in as portal_pooler and asks this function for a client's SCRAM verifier, so
-- no API password is ever written into PgBouncer's config. The function reads pg_authid, hence
-- SECURITY DEFINER owned by the superuser; it answers ONLY for the two pooled roles (never for
-- postgres, portal_owner or portal_sync) and only portal_pooler may call it.
CREATE SCHEMA IF NOT EXISTS pgbouncer;
REVOKE ALL ON SCHEMA pgbouncer FROM PUBLIC;
GRANT USAGE ON SCHEMA pgbouncer TO portal_pooler;

CREATE OR REPLACE FUNCTION pgbouncer.user_lookup(i_username text)
RETURNS TABLE (usename name, passwd text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT a.rolname, a.rolpassword
    FROM pg_catalog.pg_authid a
   WHERE a.rolname = i_username
     AND a.rolname IN ('portal_api', 'portal_auth')
     AND a.rolcanlogin
$$;

REVOKE ALL ON FUNCTION pgbouncer.user_lookup(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pgbouncer.user_lookup(text) TO portal_pooler;
