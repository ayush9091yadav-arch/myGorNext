-- Partner portal OTP functions (security design §3). Replaces the 002 stubs; signatures,
-- owners and grants are unchanged. All SECURITY DEFINER with a pinned search_path and fully
-- qualified names. Runtime roles have no USAGE on otp: these functions are their only way in.
--
-- Every limit counts requests for any number, registered or not, and an unknown, blocked or
-- firm-less number gets the same outcomes; it simply never gets a send. "Per day" = rolling 24 h.
-- Trusted-device requests count only against their own quota (5 per 24 h); the per-mobile, per-IP
-- and per-subnet limits count only new-device requests, so a stranger cannot lock a dealer out.
-- Mobiles in alert details are cut to their last 4 digits.
--
-- Trust is fixed when the code is requested (challenge.device_id), never by what a verify call
-- presents. Trusted-device and new-device codes are separate lanes (Ruling 45): a request voids
-- and inherits tries only from live codes of its own lane, so a stranger's new-device request
-- cannot cancel a signed-in partner's trusted-device code or spend its tries.
-- request_otp and verify_otp take one global transaction lock, so the per-IP, per-subnet,
-- global-cap and spray counts are exact under concurrency (fine at pilot volume).

-- guard:pgcrypto
-- 002 installs pgcrypto WITH SCHEMA otp, but IF NOT EXISTS is silent when it already lives in
-- another schema; every call below is otp-qualified, so fail here with a clear message instead.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_extension e
                   JOIN pg_catalog.pg_namespace n ON n.oid = e.extnamespace
                  WHERE e.extname = 'pgcrypto' AND n.nspname = 'otp') THEN
    RAISE EXCEPTION 'pgcrypto must be installed in schema otp (found elsewhere or missing); '
                    'drop it or move it with ALTER EXTENSION pgcrypto SET SCHEMA otp, then re-run';
  END IF;
END
$$;
-- end guard:pgcrypto

-- Seconds until `oldest` leaves a window of `win`, at least 1.
CREATE FUNCTION auth.otp_retry_after(oldest timestamptz, win interval) RETURNS int
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
  SELECT GREATEST(1, pg_catalog.ceil(EXTRACT(EPOCH FROM (oldest + win - pg_catalog.now())))::int)
$$;
REVOKE EXECUTE ON FUNCTION auth.otp_retry_after(timestamptz, interval) FROM PUBLIC;

-- The trusted device (if any) behind p_device_hash for the active person holding p_mobile.
CREATE FUNCTION auth.otp_trusted_device(p_mobile text, p_device_hash bytea) RETURNS uuid
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
  SELECT d.id
    FROM auth.trusted_device d
    JOIN auth.person p ON p.id = d.person_id
   WHERE p_device_hash IS NOT NULL
     AND d.token_hash = p_device_hash
     AND p.mobile = p_mobile
     AND p.status = 'active'
     AND d.last_used_at > pg_catalog.now() - interval '90 days'
$$;
REVOKE EXECUTE ON FUNCTION auth.otp_trusted_device(text, bytea) FROM PUBLIC;

-- ---------------------------------------------------------------- request_otp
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
BEGIN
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
    SELECT count(*), min(r.at) INTO v_n, v_oldest
      FROM otp.request_log r WHERE r.real AND r.at > v_now - interval '24 hours';
    IF v_n >= 200 THEN
      IF NOT EXISTS (SELECT 1 FROM audit.alert a
                      WHERE a.code = 'otp_global_cap' AND a.at > v_now - interval '24 hours') THEN
        INSERT INTO audit.alert (severity, code, detail)
        VALUES (1, 'otp_global_cap', pg_catalog.jsonb_build_object('sends24h', v_n));
      END IF;
      RETURN QUERY SELECT 'paused'::text, auth.otp_retry_after(v_oldest, interval '24 hours');
      RETURN;
    END IF;

    -- 3. Locked?
    SELECT nl.locked_until INTO v_until FROM otp.number_lock nl WHERE nl.mobile = p_mobile;
    IF v_until > v_now THEN
      RETURN QUERY SELECT 'locked'::text, auth.otp_retry_after(v_until, interval '0');
      RETURN;
    END IF;
  END IF;

  -- 4. Limits. Over a limit: retry when the oldest counted row leaves its window.
  IF v_trusted THEN
    SELECT count(*), min(r.at) INTO v_n, v_oldest FROM otp.request_log r
     WHERE r.mobile = p_mobile AND r.trusted AND r.at > v_now - interval '24 hours';
    IF v_n >= 5 THEN
      RETURN QUERY SELECT 'limited'::text, auth.otp_retry_after(v_oldest, interval '24 hours');
      RETURN;
    END IF;
  ELSE
    -- per mobile: 1 per 60 s, 3 per 15 min, 5 per 24 h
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
    IF v_n >= 5 THEN
      RETURN QUERY SELECT 'limited'::text, auth.otp_retry_after(v_oldest, interval '24 hours');
      RETURN;
    END IF;

    -- per IP (IPv6 /64): 10 per hour, 30 per 24 h, at most 5 different numbers per 24 h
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
    IF v_n >= 5 AND NOT EXISTS (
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

  -- A new code cancels the old one of the same lane and inherits its remaining tries
  -- (3 if void or expired). The other lane is left alone (Ruling 45).
  WITH old AS (
    UPDATE otp.challenge c SET status = 'void'
     WHERE c.mobile = p_mobile AND c.status = 'live'
       AND c.device_id IS NOT DISTINCT FROM v_device
    RETURNING c.tries_left, c.expires_at)
  SELECT min(o.tries_left) INTO v_tries FROM old o WHERE o.expires_at > v_now;

  INSERT INTO otp.challenge (mobile, person_id, binding_hash, device_id, send_state, tries_left, expires_at)
  VALUES (p_mobile, v_person, p_binding, v_device,
          CASE WHEN v_real THEN 'pending' ELSE 'none' END,
          coalesce(v_tries, 3), v_now + interval '5 minutes');

  IF v_real THEN
    PERFORM pg_catalog.pg_notify('otp_send', '');
  END IF;

  RETURN QUERY SELECT 'accepted'::text, NULL::int;
END
$$;

-- ---------------------------------------------------------------- verify_otp
CREATE OR REPLACE FUNCTION auth.verify_otp(p_mobile text, p_binding bytea, p_code text, p_device_hash bytea)
RETURNS TABLE (outcome text, person_id uuid, tries_left int)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE
  v_now     timestamptz := pg_catalog.now();
  v_trusted boolean;
  v_device  uuid;
  v_found   boolean;
  v_until   timestamptz;
  v_ch      otp.challenge%ROWTYPE;
  v_key     bytea;
  v_n       bigint;
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('mygronext.otp'));
  v_device := auth.otp_trusted_device(p_mobile, p_device_hash);

  SELECT * INTO v_ch FROM otp.challenge c
   WHERE c.mobile = p_mobile AND c.status = 'live' AND c.expires_at > v_now
     AND c.binding_hash = p_binding
   ORDER BY c.created_at DESC LIMIT 1
   FOR UPDATE;
  v_found := FOUND;

  -- The lane was fixed at request time. A trusted-device code needs that same device now; a
  -- new-device code is verified as new-device whatever token is presented.
  IF v_found AND v_ch.device_id IS NOT NULL AND v_ch.device_id IS DISTINCT FROM v_device THEN
    RETURN QUERY SELECT 'expired'::text, NULL::uuid, NULL::int;
    RETURN;
  END IF;
  v_trusted := v_found AND v_ch.device_id IS NOT NULL;

  -- Pause and lock apply to the new-device lane (and to a call with no code to check, unless it
  -- comes from a trusted device, which must not see a lock meant for strangers).
  IF NOT v_trusted AND (v_found OR v_device IS NULL) THEN
    SELECT lc.otp_paused_until INTO v_until FROM auth.login_control lc WHERE lc.id = 1;
    IF v_until > v_now THEN
      RETURN QUERY SELECT 'paused'::text, NULL::uuid, NULL::int;
      RETURN;
    END IF;
    SELECT nl.locked_until INTO v_until FROM otp.number_lock nl WHERE nl.mobile = p_mobile;
    IF v_until > v_now THEN
      RETURN QUERY SELECT 'locked'::text, NULL::uuid, NULL::int;
      RETURN;
    END IF;
  END IF;

  IF NOT v_found THEN
    RETURN QUERY SELECT 'expired'::text, NULL::uuid, NULL::int;
    RETURN;
  END IF;

  SELECT s.key INTO v_key FROM otp.secret s WHERE s.id = 1;
  IF v_ch.code_hmac IS NOT NULL
     AND p_code ~ '^\d{8}$'
     AND otp.hmac(pg_catalog.convert_to(p_code, 'UTF8'), v_key, 'sha256') = v_ch.code_hmac THEN
    UPDATE otp.challenge c SET status = 'used' WHERE c.id = v_ch.id;
    RETURN QUERY SELECT 'ok'::text, v_ch.person_id, v_ch.tries_left;
    RETURN;
  END IF;

  -- Wrong (also when no code was ever sent: an unknown number behaves the same).
  v_ch.tries_left := v_ch.tries_left - 1;
  UPDATE otp.challenge c
     SET tries_left = v_ch.tries_left,
         status = CASE WHEN v_ch.tries_left <= 0 THEN 'void' ELSE c.status END
   WHERE c.id = v_ch.id;
  INSERT INTO otp.fail_log (at, mobile, trusted) VALUES (v_now, p_mobile, v_trusted);

  IF NOT v_trusted THEN
    SELECT count(*) INTO v_n FROM otp.fail_log f
     WHERE f.mobile = p_mobile AND NOT f.trusted AND f.at > v_now - interval '24 hours';
    IF v_n >= 6 AND NOT EXISTS (SELECT 1 FROM otp.number_lock nl
                                 WHERE nl.mobile = p_mobile AND nl.locked_until > v_now) THEN
      INSERT INTO otp.number_lock (mobile, locked_until)
      VALUES (p_mobile, v_now + interval '24 hours')
      ON CONFLICT (mobile) DO UPDATE SET locked_until = EXCLUDED.locked_until;
      INSERT INTO audit.alert (severity, code, detail)
      VALUES (2, 'otp_wrong_guess_lock',
              pg_catalog.jsonb_build_object('mobileLast4', pg_catalog.right(p_mobile, 4)));
    END IF;
  END IF;

  -- Spray breaker: more than 10 failed verifies across all numbers in 10 min.
  SELECT count(*) INTO v_n FROM otp.fail_log f WHERE f.at > v_now - interval '10 minutes';
  IF v_n > 10 THEN
    UPDATE auth.login_control lc
       SET otp_paused_until = v_now + interval '15 minutes', pause_reason = 'otp_spray_breaker'
     WHERE lc.id = 1 AND (lc.otp_paused_until IS NULL OR lc.otp_paused_until <= v_now);
    IF FOUND THEN
      INSERT INTO audit.alert (severity, code, detail)
      VALUES (1, 'otp_spray_breaker', pg_catalog.jsonb_build_object('fails10m', v_n));
    END IF;
  END IF;

  RETURN QUERY SELECT 'wrong'::text, NULL::uuid, v_ch.tries_left;
END
$$;

-- ---------------------------------------------------------------- send side (worker)
CREATE OR REPLACE FUNCTION auth.claim_otp_sends(p_limit int)
RETURNS TABLE (challenge_id uuid, mobile text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
#variable_conflict use_column
BEGIN
  RETURN QUERY
  UPDATE otp.challenge c SET send_state = 'sending'
   WHERE c.id IN (SELECT q.id FROM otp.challenge q
                   WHERE q.send_state = 'pending' AND q.status = 'live'
                     AND q.expires_at > pg_catalog.now()
                   ORDER BY q.created_at
                   LIMIT p_limit
                   FOR UPDATE SKIP LOCKED)
  RETURNING c.id, c.mobile;
END
$$;

CREATE OR REPLACE FUNCTION auth.set_otp_code(p_challenge uuid, p_code text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_key bytea;
BEGIN
  IF p_code IS NULL OR p_code !~ '^\d{8}$' THEN
    RETURN false;
  END IF;
  SELECT s.key INTO v_key FROM otp.secret s WHERE s.id = 1;
  UPDATE otp.challenge c
     SET code_hmac = otp.hmac(pg_catalog.convert_to(p_code, 'UTF8'), v_key, 'sha256'),
         send_state = 'sent'
   WHERE c.id = p_challenge AND c.send_state = 'sending' AND c.status = 'live'
     AND c.expires_at > pg_catalog.now();
  RETURN FOUND;
END
$$;

CREATE OR REPLACE FUNCTION auth.fail_otp_send(p_challenge uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  UPDATE otp.challenge c SET send_state = 'failed', status = 'void' WHERE c.id = p_challenge;
END
$$;

-- Retention (security design §10): OTP records 24 h, devices 90 days after last use,
-- sent outbox rows 30 days.
CREATE OR REPLACE FUNCTION auth.purge_login_records() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_now timestamptz := pg_catalog.now();
BEGIN
  DELETE FROM otp.challenge c WHERE c.created_at < v_now - interval '24 hours';
  DELETE FROM otp.request_log r WHERE r.at < v_now - interval '24 hours';
  DELETE FROM otp.fail_log f WHERE f.at < v_now - interval '24 hours';
  DELETE FROM otp.number_lock nl WHERE nl.locked_until < v_now;
  DELETE FROM auth.trusted_device d WHERE d.last_used_at < v_now - interval '90 days';
  DELETE FROM auth.message_outbox o WHERE o.sent_at < v_now - interval '30 days';
END
$$;
