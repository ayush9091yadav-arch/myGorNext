-- Security review 30-11: Trending shows a word only when at least 5 firms searched it (was 2),
-- so a word never points at one or two dealers. Same function as 055 otherwise; the floor is
-- in the function, whatever minimum the caller passes. core.firm.group_key is the SAP customer
-- group (dealer, retailer, ...), not a family of related firms, so the count stays per firm.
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
  HAVING count(DISTINCT e.firm_id) >= greatest(p_min_firms, 5)
   ORDER BY count(DISTINCT e.person_id) DESC, count(*) DESC, 1
   LIMIT least(greatest(p_limit, 0), 20)
$$;
REVOKE ALL ON FUNCTION analytics.trending_searches(int, int, int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION analytics.trending_searches(int, int, int) TO portal_api;
