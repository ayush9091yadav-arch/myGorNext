-- 096: staff read of one person's activity (Sales Connect "Activity" on a Partner User).
-- audit.event and the otp tables are not readable by portal_sync (insert only, or reached through
-- functions). Two SECURITY DEFINER functions give the worker exactly the rows of ONE person and
-- nothing else, newest first, bounded. Additive only; no table or grant on a table changes.
--   auth.person_audit_events: audit.event rows whose actor is the person (ids, codes, times).
--   auth.person_login_log: the person's code requests, wrong codes and locks (by the person's number,
--   looked up inside; the number is never returned).
CREATE FUNCTION auth.person_audit_events(p_person uuid, p_since timestamptz, p_limit int)
RETURNS TABLE (id bigint, at timestamptz, firm_id uuid, action text, detail jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT e.id, e.at, e.firm_id, e.action, e.detail
    FROM audit.event e
   WHERE e.actor_person_id = p_person AND e.at >= p_since
   ORDER BY e.at DESC, e.id DESC
   LIMIT LEAST(GREATEST(p_limit, 1), 2000)
$$;

CREATE FUNCTION auth.person_login_log(p_person uuid, p_since timestamptz, p_limit int)
RETURNS TABLE (at timestamptz, kind text, trusted boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  WITH p AS (SELECT mobile FROM auth.person WHERE id = p_person),
  l AS (
    SELECT r.at, 'code_requested'::text AS kind, r.trusted FROM otp.request_log r, p
     WHERE r.mobile = p.mobile AND r.at >= p_since AND r.real
    UNION ALL
    SELECT f.at, 'wrong_code', f.trusted FROM otp.fail_log f, p
     WHERE f.mobile = p.mobile AND f.at >= p_since
    UNION ALL
    SELECT k.at, 'locked', k.trusted FROM otp.lock_log k, p
     WHERE k.mobile = p.mobile AND k.at >= p_since
  )
  SELECT l.at, l.kind, l.trusted FROM l ORDER BY l.at DESC
   LIMIT LEAST(GREATEST(p_limit, 1), 500)
$$;

REVOKE EXECUTE ON FUNCTION auth.person_audit_events(uuid, timestamptz, int) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION auth.person_login_log(uuid, timestamptz, int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION auth.person_audit_events(uuid, timestamptz, int) TO portal_sync;
GRANT EXECUTE ON FUNCTION auth.person_login_log(uuid, timestamptz, int) TO portal_sync;

-- The read is by person and time; the existing indexes are by firm or kind.
CREATE INDEX event_person_time_idx ON analytics.event (person_id, occurred_at DESC);
