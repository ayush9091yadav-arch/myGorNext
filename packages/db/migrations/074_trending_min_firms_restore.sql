-- 074: Trending needs 2 firms again, as in 055 (owner, 30-11). 070 raised the floor to 5, but
-- the rule is no visible change, and during the pilot (fewer than 5 firms) Trending would
-- vanish. 070 stays (it is applied); this restores the 055 function and its grants exactly.
CREATE OR REPLACE FUNCTION analytics.trending_searches(p_days int, p_min_firms int, p_limit int)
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
