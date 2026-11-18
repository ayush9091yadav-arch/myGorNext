-- Core schema: identity (auth), dealer master (core), per-dealer data (dealer), audit.
-- Runs as portal_owner (owns every object). SQL is the source of truth; src/schema.ts only mirrors it.
-- Tenant isolation: every dealer.* table has FORCED row-level security keyed on
--   SET LOCAL app.dealer_id = '<firm uuid>'   (missing/empty key => zero rows).

-- Functions created by portal_owner are not executable by PUBLIC unless granted.
ALTER DEFAULT PRIVILEGES FOR ROLE portal_owner REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;

CREATE SCHEMA auth;
CREATE SCHEMA core;
CREATE SCHEMA dealer;
CREATE SCHEMA audit;

-- ---------------------------------------------------------------- tables
CREATE TABLE auth.person (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mobile       text NOT NULL UNIQUE,          -- E.164
  display_name text NOT NULL,
  status       text NOT NULL CHECK (status IN ('active', 'blocked')),
  version      int  NOT NULL DEFAULT 1,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE core.firm (
  id        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  card_code text NOT NULL UNIQUE,
  name      text NOT NULL,
  group_key text NOT NULL,
  active    boolean NOT NULL DEFAULT false
);

CREATE TABLE auth.membership (
  person_id uuid NOT NULL REFERENCES auth.person (id),
  firm_id   uuid NOT NULL REFERENCES core.firm (id),
  role      text NOT NULL CHECK (role IN ('owner', 'accounts', 'purchaser', 'viewer')),
  status    text NOT NULL CHECK (status IN ('active', 'blocked')),
  PRIMARY KEY (person_id, firm_id)
);

CREATE TABLE dealer.credit_snapshot (
  firm_id      uuid PRIMARY KEY REFERENCES core.firm (id),
  credit_limit numeric(14, 2),
  outstanding  numeric(14, 2),
  overdue      numeric(14, 2),
  synced_at    timestamptz NOT NULL
);

CREATE TABLE audit.event (
  id              bigserial PRIMARY KEY,
  at              timestamptz NOT NULL DEFAULT now(),
  actor_person_id uuid,
  firm_id         uuid,
  action          text NOT NULL,
  detail          jsonb NOT NULL DEFAULT '{}',
  request_id      text
);

-- ---------------------------------------------------------------- row-level security
ALTER TABLE dealer.credit_snapshot ENABLE ROW LEVEL SECURITY;
ALTER TABLE dealer.credit_snapshot FORCE ROW LEVEL SECURITY;  -- the owner is bound too
-- No TO clause: applies to every role without BYPASSRLS. A non-uuid setting raises an error.
CREATE POLICY dealer_scope ON dealer.credit_snapshot
  USING (firm_id = nullif(pg_catalog.current_setting('app.dealer_id', true), '')::uuid);

-- ---------------------------------------------------------------- revocation notify
-- SECURITY INVOKER: pg_notify needs no privilege, so the updating role (portal_auth / portal_sync) suffices.
CREATE FUNCTION auth.notify_person_changed() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_TABLE_NAME = 'membership' THEN
    PERFORM pg_catalog.pg_notify('person_changed', NEW.person_id::text);
  ELSE
    PERFORM pg_catalog.pg_notify('person_changed', NEW.id::text);
  END IF;
  RETURN NULL;
END
$$;

CREATE TRIGGER person_changed AFTER UPDATE ON auth.person
  FOR EACH ROW EXECUTE FUNCTION auth.notify_person_changed();
CREATE TRIGGER person_changed AFTER UPDATE ON auth.membership
  FOR EACH ROW EXECUTE FUNCTION auth.notify_person_changed();

-- ---------------------------------------------------------------- grants
-- Nothing is granted to PUBLIC; each role gets exactly what the design lists.
GRANT USAGE ON SCHEMA dealer TO portal_api, portal_sync;
GRANT USAGE ON SCHEMA audit  TO portal_api, portal_auth;
GRANT USAGE ON SCHEMA auth   TO portal_auth, portal_sync;
GRANT USAGE ON SCHEMA core   TO portal_auth, portal_sync;

-- portal_api: dealer data (through RLS) and insert-only audit
GRANT SELECT ON ALL TABLES IN SCHEMA dealer TO portal_api;
GRANT INSERT ON audit.event TO portal_api, portal_auth;
GRANT USAGE ON SEQUENCE audit.event_id_seq TO portal_api, portal_auth;

-- portal_auth: auth schema + firm names; no dealer tables
GRANT SELECT, UPDATE ON ALL TABLES IN SCHEMA auth TO portal_auth;
GRANT SELECT ON core.firm TO portal_auth;

-- portal_sync: writes core, dealer and auth (BYPASSRLS), never audit
GRANT ALL ON ALL TABLES IN SCHEMA core, dealer, auth TO portal_sync;
