-- 055: Home polish (owner 23-11-2026, Ruling 406). 001-054 are untouched; runs after 052-054,
-- whose event kind check it extends (052 rebuilds the list by hand).
--
-- "Your recently viewed items" and "Keep shopping for" on Home, and the app-wide search
-- history with "Trending". Why two small per-person tables rather than reading
-- analytics.event: the API role may only INSERT usage events (Ruling 398 (d): a partner session
-- can never read an event, its own included), and a person must be able to remove one search
-- or clear them all, which an append-only analytics table cannot do. So the API writes these
-- rows alongside the event it already records (the product_view / group_view event of POST
-- /v1/events, the search of GET /v1/catalogue/products), under the same forced RLS as the cart
-- (firm key app.dealer_id; the API reads and writes only the session person's rows). They are
-- bounded per person (the API keeps the newest 50 views of each kind and 10 searches) and go
-- with the firm's account when it is purged (Ruling 267). Trending is the only cross-firm read:
-- a SECURITY DEFINER function returns the top search WORDS of the last days, never a firm,
-- person or count (see below).

-- ---------------------------------------------------------------- recent views
-- One row per person, firm and thing viewed (the newest view time kept). A product is named by
-- its CODE (as cart_line and bought_item), an item group by its code, so a catalogue run never
-- breaks a row; a product no longer in the catalogue is simply not shown.
CREATE TABLE dealer.recent_view (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  firm_id    uuid NOT NULL REFERENCES core.firm (id),
  person_id  uuid NOT NULL REFERENCES auth.person (id) ON DELETE CASCADE,
  kind       text NOT NULL CHECK (kind IN ('product', 'group')),
  ref        text NOT NULL CHECK (length(ref) BETWEEN 1 AND 64),
  viewed_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (firm_id, person_id, kind, ref)
);
CREATE INDEX recent_view_person_idx ON dealer.recent_view (firm_id, person_id, kind, viewed_at DESC);

-- ---------------------------------------------------------------- search history
-- The normalised words (lower case, single spaces, at most 120 characters: the same text the
-- search usage event keeps), newest time kept.
CREATE TABLE dealer.search_history (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  firm_id     uuid NOT NULL REFERENCES core.firm (id),
  person_id   uuid NOT NULL REFERENCES auth.person (id) ON DELETE CASCADE,
  q           text NOT NULL CHECK (length(q) BETWEEN 1 AND 120),
  searched_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (firm_id, person_id, q)
);
CREATE INDEX search_history_person_idx ON dealer.search_history (firm_id, person_id, searched_at DESC);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['recent_view', 'search_history'] LOOP
    EXECUTE format('ALTER TABLE dealer.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE dealer.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY dealer_scope ON dealer.%I
      USING (firm_id = nullif(pg_catalog.current_setting('app.dealer_id', true), '')::uuid)$p$, t);
  END LOOP;
END
$$;

-- The API's own, as the cart; the worker only purges them with the firm's account.
GRANT SELECT, INSERT, UPDATE, DELETE ON dealer.recent_view, dealer.search_history TO portal_api;
GRANT SELECT, DELETE ON dealer.recent_view, dealer.search_history TO portal_sync;

-- ---------------------------------------------------------------- trending searches
-- The API (portal_api) still cannot read analytics.event. This function, owned by the
-- migration role (portal_owner), returns only the top search words: searches of the last
-- p_days days that found something (results > 0) as typed (not a corrected search: its words
-- may be a typo), made by at least p_min_firms different firms (one firm's searches never show
-- on their own), ranked by the number of people who made them. Never a firm, a person, a count
-- or a time. portal_owner gets a SELECT policy on search events only, so the function can read
-- them under the forced RLS; portal_owner is the migration role and already owns the table, so
-- no runtime session gains anything.
CREATE POLICY owner_trending ON analytics.event FOR SELECT TO portal_owner
  USING (kind = 'search');

CREATE FUNCTION analytics.trending_searches(p_days int, p_min_firms int, p_limit int)
RETURNS TABLE (q text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT e.props ->> 'q' AS q
    FROM analytics.event e
   WHERE e.kind = 'search'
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

-- ---------------------------------------------------------------- usage events (Ruling 398)
-- One more kind, search_history_clear ("Clear all"; no props). The check is rebuilt from the one
-- in place, so it keeps every kind another migration added (044 adds the Wish List kinds).
DO $$
DECLARE def text;
BEGIN
  SELECT pg_catalog.pg_get_constraintdef(c.oid) INTO def
    FROM pg_catalog.pg_constraint c
   WHERE c.conrelid = 'analytics.event'::regclass AND c.conname = 'event_kind_check';
  IF def IS NULL OR position('ARRAY[' IN def) = 0 THEN
    RAISE EXCEPTION 'analytics.event_kind_check not found in the expected form';
  END IF;
  IF position('''search_history_clear''' IN def) = 0 THEN
    ALTER TABLE analytics.event DROP CONSTRAINT event_kind_check;
    EXECUTE 'ALTER TABLE analytics.event ADD CONSTRAINT event_kind_check '
      || replace(def, 'ARRAY[', 'ARRAY[''search_history_clear''::text, ');
  END IF;
END
$$;
