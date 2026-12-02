-- 073: operators can lift the spray breaker's network pauses (security review 30-11, L1).
-- otp:resume cleared only auth.login_control; portal_sync has no access to otp.*, so a network
-- the breaker caught stayed refused until its 15 min ran out. Like auth.unlock_number (011):
-- SECURITY DEFINER, pinned search_path, portal_sync only. NULL lifts every live pause, a key one.
-- Returns how many live pauses it lifted.
CREATE FUNCTION auth.resume_networks(p_net_key text) RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_n bigint;
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('mygronext.otp'));
  WITH d AS (DELETE FROM otp.network_pause np
              WHERE p_net_key IS NULL OR np.net_key = p_net_key
             RETURNING np.paused_until)
  SELECT count(*) FILTER (WHERE d.paused_until > pg_catalog.now()) INTO v_n FROM d;
  RETURN v_n::int;
END
$$;
REVOKE EXECUTE ON FUNCTION auth.resume_networks(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION auth.resume_networks(text) TO portal_sync;
