-- 088: one IP may ask codes for up to 10 different numbers a day (was 5). Owner 07-12-2026: staff
-- sign many stores in from the GroNext office network on rollout days. 001-087 are untouched.
-- The body is 068's request_otp with only the line marked 088 changed; CREATE OR REPLACE keeps
-- owners and grants. packages/db/test/otp.test.ts checks it.

-- ---------------------------------------------------------------- request_otp (068 + 088)
CREATE OR REPLACE FUNCTION auth.request_otp(p_mobile text, p_ip_key text, p_net_key text, p_binding bytea, p_device_hash bytea)
RETURNS TABLE (outcome text, retry_after_s int)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE
  v_now     timestamptz := pg_catalog.now();
  v_device  uuid;
  v_trusted boolean;
  v_person  uuid;
  v_real    boolean;
  v_tries   int;
  v_n       bigint;
  v_oldest  timestamptz;
  v_until   timestamptz;
  v_cap     int;
  v_t       int;
BEGIN
  -- 015 (re-review R1, O1): the counts below must see rows committed while the lock was awaited.
  IF pg_catalog.current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION '% must run in a read committed transaction', 'auth.request_otp'
      USING ERRCODE = 'invalid_transaction_state';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('mygronext.otp'));

  -- 1. Trusted?
  v_device  := auth.otp_trusted_device(p_mobile, p_device_hash);
  v_trusted := v_device IS NOT NULL;

  IF NOT v_trusted THEN
    -- 2. Paused? (spray breaker or manual pause, then the global daily send cap)
    SELECT lc.otp_paused_until INTO v_until FROM auth.login_control lc WHERE lc.id = 1;
    IF v_until > v_now THEN
      RETURN QUERY SELECT 'paused'::text, auth.otp_retry_after(v_until, interval '0');
      RETURN;
    END IF;
    -- 068 (security review 30-11): a network the spray breaker caught is refused on its own,
    -- with the per-network limits' answer; registered and unknown numbers alike.
    SELECT np.paused_until INTO v_until FROM otp.network_pause np WHERE np.net_key = p_net_key;
    IF v_until > v_now THEN
      RETURN QUERY SELECT 'limited'::text, auth.otp_retry_after(v_until, interval '0');
      RETURN;
    END IF;
    -- 041 (Ruling 391): the cap is auth.login_control.otp_daily_cap (2000 unless set), not 200.
    SELECT lc.otp_daily_cap INTO v_cap FROM auth.login_control lc WHERE lc.id = 1;
    SELECT count(*), min(r.at) INTO v_n, v_oldest
      FROM otp.request_log r WHERE r.real AND r.at > v_now - interval '24 hours';
    IF v_n >= v_cap THEN
      IF NOT EXISTS (SELECT 1 FROM audit.alert a
                      WHERE a.code = 'otp_global_cap' AND a.at > v_now - interval '24 hours') THEN
        INSERT INTO audit.alert (severity, code, detail)
        VALUES (1, 'otp_global_cap', pg_catalog.jsonb_build_object('sends24h', v_n, 'cap', v_cap));
        RAISE WARNING 'mygronext: OTP global cap reached (% of % real codes in 24 h); new-device sign-in paused', v_n, v_cap;
      END IF;
      RETURN QUERY SELECT 'paused'::text, auth.otp_retry_after(v_oldest, interval '24 hours');
      RETURN;
    END IF;

    -- 3. Locked? (the new-device lane's lock; 011)
    SELECT nl.locked_until INTO v_until FROM otp.number_lock nl
     WHERE nl.mobile = p_mobile AND NOT nl.trusted;
    IF v_until > v_now THEN
      RETURN QUERY SELECT 'locked'::text, auth.otp_retry_after(v_until, interval '0');
      RETURN;
    END IF;
  END IF;

  -- 3b. A trusted device whose own lane burnt 3 codes in 24 h is locked too (011).
  IF v_trusted THEN
    SELECT nl.locked_until INTO v_until FROM otp.number_lock nl
     WHERE nl.mobile = p_mobile AND nl.trusted;
    IF v_until > v_now THEN
      RETURN QUERY SELECT 'locked'::text, auth.otp_retry_after(v_until, interval '0');
      RETURN;
    END IF;
  END IF;

  -- 4. Limits. Over a limit: retry when the oldest counted row leaves its window.
  -- 041 (Ruling 391): 10 codes a day per number in either lane (was 5).
  IF v_trusted THEN
    SELECT count(*), min(r.at) INTO v_n, v_oldest FROM otp.request_log r
     WHERE r.mobile = p_mobile AND r.trusted AND r.at > v_now - interval '24 hours';
    IF v_n >= 10 THEN
      RETURN QUERY SELECT 'limited'::text, auth.otp_retry_after(v_oldest, interval '24 hours');
      RETURN;
    END IF;
  ELSE
    -- per mobile: 1 per 60 s, 3 per 15 min, 10 per 24 h
    SELECT count(*), min(r.at) INTO v_n, v_oldest FROM otp.request_log r
     WHERE r.mobile = p_mobile AND NOT r.trusted AND r.at > v_now - interval '60 seconds';
    IF v_n >= 1 THEN
      RETURN QUERY SELECT 'limited'::text, auth.otp_retry_after(v_oldest, interval '60 seconds');
      RETURN;
    END IF;
    SELECT count(*), min(r.at) INTO v_n, v_oldest FROM otp.request_log r
     WHERE r.mobile = p_mobile AND NOT r.trusted AND r.at > v_now - interval '15 minutes';
    IF v_n >= 3 THEN
      RETURN QUERY SELECT 'limited'::text, auth.otp_retry_after(v_oldest, interval '15 minutes');
      RETURN;
    END IF;
    SELECT count(*), min(r.at) INTO v_n, v_oldest FROM otp.request_log r
     WHERE r.mobile = p_mobile AND NOT r.trusted AND r.at > v_now - interval '24 hours';
    IF v_n >= 10 THEN
      RETURN QUERY SELECT 'limited'::text, auth.otp_retry_after(v_oldest, interval '24 hours');
      RETURN;
    END IF;

    -- per IP (IPv6 /64): 10 per hour, 30 per 24 h, at most 10 different numbers per 24 h (088; was 5)
    SELECT count(*), min(r.at) INTO v_n, v_oldest FROM otp.request_log r
     WHERE r.ip_key = p_ip_key AND NOT r.trusted AND r.at > v_now - interval '1 hour';
    IF v_n >= 10 THEN
      RETURN QUERY SELECT 'limited'::text, auth.otp_retry_after(v_oldest, interval '1 hour');
      RETURN;
    END IF;
    SELECT count(*), min(r.at) INTO v_n, v_oldest FROM otp.request_log r
     WHERE r.ip_key = p_ip_key AND NOT r.trusted AND r.at > v_now - interval '24 hours';
    IF v_n >= 30 THEN
      RETURN QUERY SELECT 'limited'::text, auth.otp_retry_after(v_oldest, interval '24 hours');
      RETURN;
    END IF;
    -- a number already seen from this IP does not add to the count; a new one waits until the
    -- first number drops out (its latest request leaves the window)
    SELECT count(*), min(m.last_at) INTO v_n, v_oldest FROM (
      SELECT r.mobile, max(r.at) AS last_at FROM otp.request_log r
       WHERE r.ip_key = p_ip_key AND NOT r.trusted AND r.at > v_now - interval '24 hours'
       GROUP BY r.mobile) m;
    IF v_n >= 10 AND NOT EXISTS (
      SELECT 1 FROM otp.request_log r
       WHERE r.ip_key = p_ip_key AND NOT r.trusted AND r.mobile = p_mobile
         AND r.at > v_now - interval '24 hours') THEN
      RETURN QUERY SELECT 'limited'::text, auth.otp_retry_after(v_oldest, interval '24 hours');
      RETURN;
    END IF;

    -- per subnet (IPv4 /24, IPv6 /48): 30 per hour, 100 per 24 h
    SELECT count(*), min(r.at) INTO v_n, v_oldest FROM otp.request_log r
     WHERE r.net_key = p_net_key AND NOT r.trusted AND r.at > v_now - interval '1 hour';
    IF v_n >= 30 THEN
      RETURN QUERY SELECT 'limited'::text, auth.otp_retry_after(v_oldest, interval '1 hour');
      RETURN;
    END IF;
    SELECT count(*), min(r.at) INTO v_n, v_oldest FROM otp.request_log r
     WHERE r.net_key = p_net_key AND NOT r.trusted AND r.at > v_now - interval '24 hours';
    IF v_n >= 100 THEN
      RETURN QUERY SELECT 'limited'::text, auth.otp_retry_after(v_oldest, interval '24 hours');
      RETURN;
    END IF;
  END IF;

  -- 5. Accepted. real = an active person, past login_not_before, with an active membership on
  -- an active firm. Nothing else differs for an unknown number: same rows, same outcome.
  SELECT p.id,
         p.status = 'active'
           AND (p.login_not_before IS NULL OR p.login_not_before <= v_now)
           AND EXISTS (SELECT 1 FROM auth.membership m JOIN core.firm f ON f.id = m.firm_id
                        WHERE m.person_id = p.id AND m.status = 'active' AND f.active)
    INTO v_person, v_real
    FROM auth.person p WHERE p.mobile = p_mobile;
  v_real := coalesce(v_real, false);

  INSERT INTO otp.request_log (at, mobile, ip_key, net_key, trusted, real)
  VALUES (v_now, p_mobile, p_ip_key, p_net_key, v_trusted, v_real);

  -- 041 (Ruling 391): early warnings at 70 % and 90 % of the global cap, each at most once a
  -- day: an alert row (the alert dispatcher sends it on) and a warning in the Postgres log.
  IF v_real THEN
    SELECT lc.otp_daily_cap INTO v_cap FROM auth.login_control lc WHERE lc.id = 1;
    SELECT count(*) INTO v_n
      FROM otp.request_log r WHERE r.real AND r.at > v_now - interval '24 hours';
    FOREACH v_t IN ARRAY ARRAY[90, 70] LOOP
      IF v_n * 100 >= v_t::bigint * v_cap AND NOT EXISTS (
           SELECT 1 FROM audit.alert a
            WHERE a.code = 'otp_global_cap_' || v_t AND a.at > v_now - interval '24 hours') THEN
        INSERT INTO audit.alert (severity, code, detail)
        VALUES (CASE WHEN v_t >= 90 THEN 1 ELSE 2 END, 'otp_global_cap_' || v_t,
                pg_catalog.jsonb_build_object('sends24h', v_n, 'cap', v_cap, 'percent', v_t));
        RAISE WARNING 'mygronext: OTP sends at % %% of the global cap (% of % in 24 h)', v_t, v_n, v_cap;
      END IF;
    END LOOP;
  END IF;

  -- A new code cancels the old one of the same lane and inherits its remaining tries
  -- (3 if void or expired). The other lane is left alone (Ruling 45).
  WITH old AS (
    UPDATE otp.challenge c SET status = 'void'
     WHERE c.mobile = p_mobile AND c.status = 'live'
       AND c.device_id IS NOT DISTINCT FROM v_device
    RETURNING c.tries_left, c.expires_at)
  SELECT min(o.tries_left) INTO v_tries FROM old o WHERE o.expires_at > v_now;

  -- 027 (Ruling 240): the challenge keeps the request's network, for the spray breaker.
  INSERT INTO otp.challenge (mobile, person_id, binding_hash, device_id, send_state, tries_left, expires_at, net_key)
  VALUES (p_mobile, v_person, p_binding, v_device,
          CASE WHEN v_real THEN 'pending' ELSE 'none' END,
          coalesce(v_tries, 3), v_now + interval '5 minutes', p_net_key);

  IF v_real THEN
    PERFORM pg_catalog.pg_notify('otp_send', '');
  END IF;

  RETURN QUERY SELECT 'accepted'::text, NULL::int;
END
$$;

