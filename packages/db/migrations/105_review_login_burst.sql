-- 105 (owner 15-12-2026, Ruling 561): the store reviewer's number doubles as the demo number for
-- presentations. Up to 20 phones must be able to sign in within one minute, and at most 20 new
-- phones a day.
--
-- Until now auth.request_review_otp ran auth.request_otp unchanged: 1 new-device code per 60 s,
-- 3 per 15 min, 10 per 24 h for the number, and each new request voided the previous phone's
-- live code, so phones asking at the same time cancelled each other.
--
-- For the new-device lane of the reviewer number only (auth.review_login_open must be true: the
-- Sales Connect switch on, its until date not passed, and the number's person in demo stores
-- only), this function now:
--   * allows 20 new-device codes per 24 h, with no per-minute or per-15-minute limit;
--   * leaves the other phones' live codes alone (each code is found by its own flow secret);
--   * keeps the global pause, the network pause, the per-IP wrong-guess limit and the number lock.
-- A trusted device of that number, and every other number, still go through auth.request_otp.

CREATE OR REPLACE FUNCTION auth.request_review_otp(p_mobile text, p_ip_key text, p_net_key text, p_binding bytea, p_device_hash bytea)
RETURNS TABLE (outcome text, retry_after_s int)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE
  v_now    timestamptz := pg_catalog.now();
  v_person uuid;
  v_n      bigint;
  v_oldest timestamptz;
  v_until  timestamptz;
  v_outcome text;
  v_retry   int;
BEGIN
  IF NOT auth.review_login_open(p_mobile) THEN
    RETURN QUERY SELECT 'closed'::text, NULL::int;
    RETURN;
  END IF;

  -- A trusted device of the demo number: its own lane, exactly as before.
  IF auth.otp_trusted_device(p_mobile, p_device_hash) IS NOT NULL THEN
    SELECT r.outcome, r.retry_after_s INTO v_outcome, v_retry
      FROM auth.request_otp(p_mobile, p_ip_key, p_net_key, p_binding, p_device_hash) r;
    IF v_outcome = 'accepted' THEN
      UPDATE otp.challenge c SET send_state = 'none'
       WHERE c.mobile = p_mobile AND c.binding_hash = p_binding AND c.status = 'live'
         AND c.send_state = 'pending';
    END IF;
    RETURN QUERY SELECT v_outcome, v_retry;
    RETURN;
  END IF;

  IF pg_catalog.current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION '% must run in a read committed transaction', 'auth.request_review_otp'
      USING ERRCODE = 'invalid_transaction_state';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('mygronext.otp'));

  -- Pauses and the lock, as in request_otp.
  SELECT lc.otp_paused_until INTO v_until FROM auth.login_control lc WHERE lc.id = 1;
  IF v_until > v_now THEN
    RETURN QUERY SELECT 'paused'::text, auth.otp_retry_after(v_until, interval '0');
    RETURN;
  END IF;
  SELECT np.paused_until INTO v_until FROM otp.network_pause np WHERE np.net_key = p_net_key;
  IF v_until > v_now THEN
    RETURN QUERY SELECT 'limited'::text, auth.otp_retry_after(v_until, interval '0');
    RETURN;
  END IF;
  v_until := auth.otp_ip_guess_until(p_ip_key, v_now);
  IF v_until IS NOT NULL THEN
    RETURN QUERY SELECT 'limited'::text, auth.otp_retry_after(v_until, interval '0');
    RETURN;
  END IF;
  SELECT nl.locked_until INTO v_until FROM otp.number_lock nl
   WHERE nl.mobile = p_mobile AND NOT nl.trusted;
  IF v_until > v_now THEN
    RETURN QUERY SELECT 'locked'::text, auth.otp_retry_after(v_until, interval '0');
    RETURN;
  END IF;

  -- The demo number's own limit: 20 new phones a day, no per-minute limit.
  SELECT count(*), min(r.at) INTO v_n, v_oldest FROM otp.request_log r
   WHERE r.mobile = p_mobile AND NOT r.trusted AND r.at > v_now - interval '24 hours';
  IF v_n >= 20 THEN
    RETURN QUERY SELECT 'limited'::text, auth.otp_retry_after(v_oldest, interval '24 hours');
    RETURN;
  END IF;

  SELECT p.id INTO v_person FROM auth.person p WHERE p.mobile = p_mobile;
  INSERT INTO otp.request_log (at, mobile, ip_key, net_key, trusted, real)
  VALUES (v_now, p_mobile, p_ip_key, p_net_key, false, true);

  -- No other live code of the number is voided: each phone's code is found by its flow secret.
  -- Nothing is sent (send_state none); the API arms the code after checking the fixed code.
  INSERT INTO otp.challenge (mobile, person_id, binding_hash, device_id, send_state, tries_left, expires_at, net_key, ip_key)
  VALUES (p_mobile, v_person, p_binding, NULL, 'none', 3, v_now + interval '5 minutes', p_net_key, p_ip_key);

  RETURN QUERY SELECT 'accepted'::text, NULL::int;
END
$$;

REVOKE EXECUTE ON FUNCTION auth.request_review_otp(text, text, text, bytea, bytea) FROM PUBLIC;
