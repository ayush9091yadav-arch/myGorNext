-- 013: Ruling 62 (Task 12b review I1 option (a), and M2).
--
-- 011 replaced 003's "6 new-device wrong guesses a day" with "3 burnt codes a day". A code's tries
-- reset when it expires, so guessing twice per code and letting it expire never burnt one: up to
-- about 12 wrong guesses a day per number with no lock. The new-device lane now ALSO locks at 9
-- wrong guesses within 24 h, counted from otp.fail_log (3 codes' worth). Two burnt codes (6
-- guesses) still do not lock. The trusted lane is unchanged: only its burnt codes lock it.
--
-- auth.unlock_number also clears that number's new-device fail_log rows; otherwise an unlocked
-- number would re-lock on its next wrong guess. (Trusted-lane rows stay: they never lock.)
-- The spray breaker still counts fail_log across all numbers; an unlock removes at most that
-- number's rows from its 10-minute window.
--
-- Only these two functions change (CREATE OR REPLACE keeps their grants). 011 is untouched.

-- ---------------------------------------------------------------- verify_otp (011 + Ruling 62)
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
  v_rule    text;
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
  -- in one lane within 24 h lock that lane for 24 h.
  IF v_ch.tries_left <= 0 THEN
    INSERT INTO otp.burnt_code (challenge_id, at, mobile, trusted)
    VALUES (v_ch.id, v_now, p_mobile, v_trusted)
    ON CONFLICT (challenge_id) DO NOTHING;
    SELECT count(*) INTO v_n FROM otp.burnt_code b
     WHERE b.mobile = p_mobile AND b.trusted = v_trusted AND b.at > v_now - interval '24 hours';
    IF v_n >= 3 THEN v_rule := 'burnt_codes'; END IF;
  END IF;
  -- Ruling 62 (013): the new-device lane also locks at 9 wrong guesses in 24 h (3 codes' worth),
  -- so guessing twice per code and letting it expire cannot dodge the burnt-code count.
  IF v_rule IS NULL AND NOT v_trusted THEN
    SELECT count(*) INTO v_n FROM otp.fail_log f
     WHERE f.mobile = p_mobile AND NOT f.trusted AND f.at > v_now - interval '24 hours';
    IF v_n >= 9 THEN v_rule := 'wrong_guesses'; END IF;
  END IF;
  IF v_rule IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM otp.number_lock nl
                    WHERE nl.mobile = p_mobile AND nl.trusted = v_trusted
                      AND nl.locked_until > v_now) THEN
      INSERT INTO otp.number_lock (mobile, trusted, locked_until)
      VALUES (p_mobile, v_trusted, v_now + interval '24 hours')
      ON CONFLICT (mobile, trusted) DO UPDATE SET locked_until = EXCLUDED.locked_until;
      INSERT INTO audit.alert (severity, code, detail)
      VALUES (2, 'otp_wrong_guess_lock',
              pg_catalog.jsonb_build_object('mobileLast4', pg_catalog.right(p_mobile, 4),
                                            'lane', CASE WHEN v_trusted THEN 'trusted'
                                                         ELSE 'new_device' END,
                                            'rule', v_rule));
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

-- ---------------------------------------------------------------- unlock (011 + M2)
-- Removes every lock and burnt code of one number, and its new-device wrong guesses (Ruling 62).
-- was_locked: a live lock was removed. burnt: burnt codes removed.
CREATE OR REPLACE FUNCTION auth.unlock_number(p_mobile text)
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
  DELETE FROM otp.fail_log f WHERE f.mobile = p_mobile AND NOT f.trusted;
  RETURN QUERY SELECT v_locked > 0, v_burnt::int;
END
$$;
