-- 094: brand logins (owner 08-12-2026). A brand's person (a Third Party Employee in Sales Connect,
-- approved by the Credit Head) signs in like a store user but belongs to no store: they see only
-- the products and brand pages of the brands GroNext allows them. 001-093 are untouched; additive
-- only.
--
-- auth.person.kind       'store' (every existing person, the default) or 'brand'. Set once by
--                        provisioning (brand.upsert); a person never changes kind.
-- auth.person.valid_until  a brand person's last day (the Third Party Employee's To Date, IST);
--                        null = no end. Never set for a store person.
-- auth.brand_scope       the brand codes (catalogue.brand.code) a brand person may see. Read by
--                        portal_auth at login and on every request (the session cache); written
--                        only by portal_sync. No firm_id, so no row-level security: the API never
--                        reads it with the dealer pool.
-- A brand person can never hold a store membership (trigger below), so no store data path can
-- ever be reached through one. Changing kind, valid_until or the scope raises auth.person.version
-- (the person_guard trigger already requires it for kind and valid_until; the receiver bumps it
-- with every scope change), which ends the person's sessions.
-- analytics.event: a brand person's usage events carry no store (firm_id null, audience
-- 'brand'); every store event stays as it was. Trending searches count stores only.

ALTER TABLE auth.person
  ADD COLUMN kind text NOT NULL DEFAULT 'store' CHECK (kind IN ('store', 'brand')),
  ADD COLUMN valid_until date,
  ADD CONSTRAINT person_valid_until_brand CHECK (valid_until IS NULL OR kind = 'brand');

-- A person never changes kind (a store login cannot become a brand login or the other way).
CREATE FUNCTION auth.person_kind_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NEW.kind IS DISTINCT FROM OLD.kind THEN
    RAISE EXCEPTION 'a person cannot change kind' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
REVOKE EXECUTE ON FUNCTION auth.person_kind_guard() FROM PUBLIC;
CREATE TRIGGER person_kind_guard BEFORE UPDATE ON auth.person
  FOR EACH ROW EXECUTE FUNCTION auth.person_kind_guard();

-- A brand person never joins a store.
CREATE FUNCTION auth.membership_store_only() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM auth.person p WHERE p.id = NEW.person_id AND p.kind <> 'store') THEN
    RAISE EXCEPTION 'a brand person cannot join a store' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
REVOKE EXECUTE ON FUNCTION auth.membership_store_only() FROM PUBLIC;
CREATE TRIGGER membership_store_only BEFORE INSERT OR UPDATE ON auth.membership
  FOR EACH ROW EXECUTE FUNCTION auth.membership_store_only();

CREATE TABLE auth.brand_scope (
  person_id  uuid NOT NULL REFERENCES auth.person (id) ON DELETE CASCADE,
  brand_code text NOT NULL CHECK (length(brand_code) BETWEEN 1 AND 64),
  PRIMARY KEY (person_id, brand_code)
);

-- Only a brand person may have a scope.
CREATE FUNCTION auth.brand_scope_brand_only() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM auth.person p WHERE p.id = NEW.person_id AND p.kind = 'brand'
                    AND p.erased_at IS NULL) THEN
    RAISE EXCEPTION 'only a brand person has a brand scope' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
REVOKE EXECUTE ON FUNCTION auth.brand_scope_brand_only() FROM PUBLIC;
CREATE TRIGGER brand_scope_brand_only BEFORE INSERT OR UPDATE ON auth.brand_scope
  FOR EACH ROW EXECUTE FUNCTION auth.brand_scope_brand_only();
-- A scope change also tells every API replica's session cache at once.
CREATE FUNCTION auth.notify_brand_scope_changed() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM pg_catalog.pg_notify('person_changed',
    (CASE WHEN TG_OP = 'DELETE' THEN OLD.person_id ELSE NEW.person_id END)::text);
  RETURN NULL;
END
$$;
REVOKE EXECUTE ON FUNCTION auth.notify_brand_scope_changed() FROM PUBLIC;
CREATE TRIGGER person_changed AFTER INSERT OR UPDATE OR DELETE ON auth.brand_scope
  FOR EACH ROW EXECUTE FUNCTION auth.notify_brand_scope_changed();

GRANT SELECT ON auth.brand_scope TO portal_auth;
GRANT SELECT, INSERT, UPDATE, DELETE ON auth.brand_scope TO portal_sync;

-- ---------------------------------------------------------------- usage events
ALTER TABLE analytics.event
  ADD COLUMN audience text NOT NULL DEFAULT 'store' CHECK (audience IN ('store', 'brand')),
  ALTER COLUMN firm_id DROP NOT NULL,
  ADD CONSTRAINT event_audience_firm CHECK ((audience = 'store') = (firm_id IS NOT NULL));

-- 074's function, with brand people's searches left out (only stores make a search trending).
CREATE OR REPLACE FUNCTION analytics.trending_searches(p_days int, p_min_firms int, p_limit int)
RETURNS TABLE (q text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT e.props ->> 'q' AS q
    FROM analytics.event e
   WHERE e.kind = 'search'
     AND e.audience = 'store'
     AND e.occurred_at >= pg_catalog.now() - pg_catalog.make_interval(days => least(greatest(p_days, 1), 30))
     AND (e.props ->> 'results') ~ '^[0-9]+$' AND (e.props ->> 'results')::int > 0
     AND coalesce(e.props ->> 'fix', 'none') <> 'corrected'
     AND length(e.props ->> 'q') BETWEEN 1 AND 120
   GROUP BY 1
  HAVING count(DISTINCT e.firm_id) >= greatest(p_min_firms, 2)
   ORDER BY count(DISTINCT e.person_id) DESC, count(*) DESC, 1
   LIMIT least(greatest(p_limit, 0), 20)
$$;
REVOKE ALL ON FUNCTION analytics.trending_searches(int, int, int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION analytics.trending_searches(int, int, int) TO portal_api;
