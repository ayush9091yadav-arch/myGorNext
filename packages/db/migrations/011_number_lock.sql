-- Partner portal: the 24-hour number lock (Ruling 57/59, Task 12b). 001-010 are immutable;
-- this migration is additive: it replaces function bodies (signatures, owners and grants are
-- unchanged) and adds one table, one column and one admin function.
--
-- The rule: a code is "burnt" when wrong guesses use up its tries (OTP_TRIES_PER_CODE). When a
-- number burns OTP_BURNT_CODES_LOCK = 3 codes within 24 h, it is locked for 24 h: request_otp
-- and verify_otp answer 'locked' with retry_after_s, which the API sends as `login_locked`
-- (429, Retry-After). This replaces 003's rule of 6 new-device wrong guesses in 24 h. A code
-- voided by a new request is not burnt: the new code inherits its remaining tries (003), so
-- asking for codes never resets the count of wrong guesses.
--
-- Lanes (Ruling 45): the lock is kept per lane, as the send quotas are. New-device burns lock
-- the new-device lane only, so a stranger who asks for codes for a partner's number and guesses
-- wrong cannot lock out the partner's trusted device. A trusted device that burns 3 codes of
-- its own lane locks that lane the same way; only that device can burn trusted-lane codes.
--
-- Anti-enumeration: an unregistered (or blocked, or firm-less) number gets challenges that are
-- never sent, and every guess on them is wrong, so the same 3 x 3 wrong guesses burn and lock it
-- exactly like a registered one; the answers are identical either way.
--
-- auth.unlock_number(mobile), for portal_sync (admin CLI `number:unlock`), removes both lanes'
-- locks and burns for that number.

CREATE TABLE otp.burnt_code (
  challenge_id uuid PRIMARY KEY,
  at           timestamptz NOT NULL,
  mobile       text NOT NULL,
  trusted      boolean NOT NULL
);
CREATE INDEX burnt_code_mobile ON otp.burnt_code (mobile, trusted, at);
CREATE INDEX burnt_code_at ON otp.burnt_code (at);

-- One lock per lane. Rows written before 011 are new-device locks.
ALTER TABLE otp.number_lock ADD COLUMN trusted boolean NOT NULL DEFAULT false;
ALTER TABLE otp.number_lock DROP CONSTRAINT number_lock_pkey;
ALTER TABLE otp.number_lock ADD PRIMARY KEY (mobile, trusted);

-- ---------------------------------------------------------------- request_otp (003 + lane lock)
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

-- ---------------------------------------------------------------- verify_otp (003 + burns)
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
    SELECT nl.locked_until INTO v_until FROM otp.number_lock nl
     WHERE nl.mobile = p_mobile AND NOT nl.trusted;
    IF v_until > v_now THEN
      RETURN QUERY SELECT 'locked'::text, NULL::uuid, NULL::int;
      RETURN;
    END IF;
  END IF;
  -- The trusted lane has its own lock (011): only that device's burnt codes set it.
  IF v_trusted THEN
    SELECT nl.locked_until INTO v_until FROM otp.number_lock nl
     WHERE nl.mobile = p_mobile AND nl.trusted;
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

  -- Ruling 57 (011): this guess used up the code's tries, so the code is burnt. Three burnt codes
  -- in one lane within 24 h lock that lane for 24 h. (Was: 6 new-device wrong guesses.)
  IF v_ch.tries_left <= 0 THEN
    INSERT INTO otp.burnt_code (challenge_id, at, mobile, trusted)
    VALUES (v_ch.id, v_now, p_mobile, v_trusted)
    ON CONFLICT (challenge_id) DO NOTHING;
    SELECT count(*) INTO v_n FROM otp.burnt_code b
     WHERE b.mobile = p_mobile AND b.trusted = v_trusted AND b.at > v_now - interval '24 hours';
    IF v_n >= 3 AND NOT EXISTS (SELECT 1 FROM otp.number_lock nl
                                 WHERE nl.mobile = p_mobile AND nl.trusted = v_trusted
                                   AND nl.locked_until > v_now) THEN
      INSERT INTO otp.number_lock (mobile, trusted, locked_until)
      VALUES (p_mobile, v_trusted, v_now + interval '24 hours')
      ON CONFLICT (mobile, trusted) DO UPDATE SET locked_until = EXCLUDED.locked_until;
      INSERT INTO audit.alert (severity, code, detail)
      VALUES (2, 'otp_wrong_guess_lock',
              pg_catalog.jsonb_build_object('mobileLast4', pg_catalog.right(p_mobile, 4),
                                            'lane', CASE WHEN v_trusted THEN 'trusted'
                                                         ELSE 'new_device' END));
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

-- ---------------------------------------------------------------- verify_otp_login (005)
-- Same as 005, but a number may now hold a lock per lane: Retry-After is the later live one.
CREATE OR REPLACE FUNCTION auth.verify_otp_login(p_mobile text, p_binding bytea, p_code text, p_device_hash bytea)
RETURNS TABLE (outcome text, person_id uuid, tries_left int, device_id uuid, retry_after_s int)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE
  v_outcome text;
  v_person  uuid;
  v_tries   int;
  v_device  uuid;
  v_retry   int;
  v_until   timestamptz;
BEGIN
  SELECT v.outcome, v.person_id, v.tries_left INTO v_outcome, v_person, v_tries
    FROM auth.verify_otp(p_mobile, p_binding, p_code, p_device_hash) v;

  IF v_outcome = 'ok' THEN
    -- verify_otp just marked exactly this challenge used (the binding is a random secret).
    SELECT c.device_id INTO v_device FROM otp.challenge c
     WHERE c.mobile = p_mobile AND c.binding_hash = p_binding AND c.status = 'used'
     ORDER BY c.created_at DESC LIMIT 1;
  ELSIF v_outcome = 'locked' THEN
    SELECT max(nl.locked_until) INTO v_until FROM otp.number_lock nl
     WHERE nl.mobile = p_mobile AND nl.locked_until > pg_catalog.now();
    IF v_until IS NOT NULL THEN v_retry := auth.otp_retry_after(v_until, interval '0'); END IF;
  ELSIF v_outcome = 'paused' THEN
    SELECT lc.otp_paused_until INTO v_until FROM auth.login_control lc WHERE lc.id = 1;
    IF v_until IS NOT NULL THEN v_retry := auth.otp_retry_after(v_until, interval '0'); END IF;
  END IF;

  RETURN QUERY SELECT v_outcome, v_person, v_tries, v_device, v_retry;
END
$$;

-- ---------------------------------------------------------------- unlock (admin CLI)
-- Removes every lock and burnt code of one number. was_locked: a live lock was removed.
CREATE FUNCTION auth.unlock_number(p_mobile text)
RETURNS TABLE (was_locked boolean, burnt int)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE
  v_locked bigint;
  v_burnt  bigint;
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('mygronext.otp'));
  WITH d AS (DELETE FROM otp.number_lock nl WHERE nl.mobile = p_mobile RETURNING nl.locked_until)
  SELECT count(*) FILTER (WHERE d.locked_until > pg_catalog.now()) INTO v_locked FROM d;
  WITH d AS (DELETE FROM otp.burnt_code b WHERE b.mobile = p_mobile RETURNING 1)
  SELECT count(*) INTO v_burnt FROM d;
  RETURN QUERY SELECT v_locked > 0, v_burnt::int;
END
$$;
REVOKE EXECUTE ON FUNCTION auth.unlock_number(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION auth.unlock_number(text) TO portal_sync;

-- ---------------------------------------------------------------- retention (003 + burns)
CREATE OR REPLACE FUNCTION auth.purge_login_records() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_now timestamptz := pg_catalog.now();
BEGIN
  DELETE FROM otp.challenge c WHERE c.created_at < v_now - interval '24 hours';
  DELETE FROM otp.request_log r WHERE r.at < v_now - interval '24 hours';
  DELETE FROM otp.fail_log f WHERE f.at < v_now - interval '24 hours';
  DELETE FROM otp.number_lock nl WHERE nl.locked_until < v_now;
  DELETE FROM otp.burnt_code b WHERE b.at < v_now - interval '24 hours';
  DELETE FROM auth.trusted_device d WHERE d.last_used_at < v_now - interval '90 days';
  DELETE FROM auth.message_outbox o WHERE o.sent_at < v_now - interval '30 days';
END
$$;
