-- 072: verify_otp honours the network pause (security review 30-11). 068 checked
-- otp.network_pause only in request_otp, so codes asked for before a pause could still be guessed
-- from the paused network, and those fails counted toward the global 50-numbers/10-networks
-- pause. Now a new-device code whose network (the challenge's, fixed at request) is paused
-- answers 'limited', as request_otp does, before the code is checked: no try spent, no fail_log
-- row, registered and unknown numbers alike; and fails logged while their network was paused
-- do not count toward the breakers. verify_otp_login gives 'limited' the pause's Retry-After.
-- Bodies are copied from 068 (verify_otp) and 011 (verify_otp_login) with only the lines marked
-- 072 changed; CREATE OR REPLACE keeps owners and grants. packages/db/test/otp.test.ts checks it.

-- ---------------------------------------------------------------- verify_otp (068 + 072)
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
  v_numbers bigint;
  v_nets    bigint;
  v_since   timestamptz;
  v_locks   bigint;
  v_secs    int;
  v_paused  bigint;
BEGIN
  -- 016 (Ruling 65): tries, burnt codes and locks are counted after the lock; a fixed older
  -- snapshot would miss guesses committed meanwhile.
  IF pg_catalog.current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION '% must run in a read committed transaction', 'auth.verify_otp'
      USING ERRCODE = 'invalid_transaction_state';
  END IF;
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
  -- Security I1 (014): a code asked for on a number the person no longer has is dead. A held
  -- contact change can apply between request and verify; the old number must not sign in.
  IF v_found AND v_ch.person_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM auth.person p WHERE p.id = v_ch.person_id AND p.mobile = p_mobile) THEN
    UPDATE otp.challenge c SET status = 'void' WHERE c.id = v_ch.id;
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
    -- 072 (security review 30-11): a code asked for from a network the spray breaker caught
    -- waits out the pause like a new request, before the code is checked: no try spent and no
    -- fail_log row, so guesses from there no longer feed the breakers.
    IF v_found THEN
      SELECT np.paused_until INTO v_until FROM otp.network_pause np
       WHERE np.net_key = v_ch.net_key;
      IF v_until > v_now THEN
        RETURN QUERY SELECT 'limited'::text, NULL::uuid, NULL::int;
        RETURN;
      END IF;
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
  INSERT INTO otp.fail_log (at, mobile, trusted, net_key)
  VALUES (v_now, p_mobile, v_trusted, v_ch.net_key);

  -- 041 (Ruling 391): the triggers count only what happened after this lane's last lock (within
  -- 24 h), so each lock needs a fresh 3 burnt codes or 9 wrong guesses; and the lock escalates
  -- with the locks of the last 24 h: 15 min, then 1 h, then 4 h (never longer).
  SELECT count(*), max(l.at) INTO v_locks, v_since FROM otp.lock_log l
   WHERE l.mobile = p_mobile AND l.trusted = v_trusted AND l.at > v_now - interval '24 hours';
  v_since := greatest(v_now - interval '24 hours', coalesce(v_since, '-infinity'::timestamptz));

  -- Ruling 57 (011): this guess used up the code's tries, so the code is burnt. Three burnt codes
  -- in one lane lock that lane (Ruling 391: counted since v_since).
  IF v_ch.tries_left <= 0 THEN
    INSERT INTO otp.burnt_code (challenge_id, at, mobile, trusted)
    VALUES (v_ch.id, v_now, p_mobile, v_trusted)
    ON CONFLICT (challenge_id) DO NOTHING;
    SELECT count(*) INTO v_n FROM otp.burnt_code b
     WHERE b.mobile = p_mobile AND b.trusted = v_trusted AND b.at > v_since;
    IF v_n >= 3 THEN v_rule := 'burnt_codes'; END IF;
  END IF;
  -- Ruling 62 (013): the new-device lane also locks at 9 wrong guesses in 24 h (3 codes' worth),
  -- so guessing twice per code and letting it expire cannot dodge the burnt-code count.
  IF v_rule IS NULL AND NOT v_trusted THEN
    SELECT count(*) INTO v_n FROM otp.fail_log f
     WHERE f.mobile = p_mobile AND NOT f.trusted AND f.at > v_since;
    IF v_n >= 9 THEN v_rule := 'wrong_guesses'; END IF;
  END IF;
  IF v_rule IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM otp.number_lock nl
                    WHERE nl.mobile = p_mobile AND nl.trusted = v_trusted
                      AND nl.locked_until > v_now) THEN
      v_secs := CASE WHEN v_locks = 0 THEN 900 WHEN v_locks = 1 THEN 3600 ELSE 14400 END;
      INSERT INTO otp.number_lock (mobile, trusted, locked_until)
      VALUES (p_mobile, v_trusted, v_now + pg_catalog.make_interval(secs => v_secs))
      ON CONFLICT (mobile, trusted) DO UPDATE SET locked_until = EXCLUDED.locked_until;
      INSERT INTO otp.lock_log (at, mobile, trusted, seconds) VALUES (v_now, p_mobile, v_trusted, v_secs);
      INSERT INTO audit.alert (severity, code, detail)
      VALUES (2, 'otp_wrong_guess_lock',
              pg_catalog.jsonb_build_object('mobileLast4', pg_catalog.right(p_mobile, 4),
                                            'lane', CASE WHEN v_trusted THEN 'trusted'
                                                         ELSE 'new_device' END,
                                            'rule', v_rule,
                                            'lockSeconds', v_secs,
                                            'lockNo', v_locks + 1));
    END IF;
  END IF;

  -- Spray breaker (027, Ruling 240, security M8): the wrong guesses of the last 10 min span more
  -- than 10 distinct numbers from at least 3 distinct networks. Rows without a network (written
  -- before 027) count together as one 'unknown' network.
  SELECT count(*), count(DISTINCT f.mobile),
         count(DISTINCT f.net_key) + CASE WHEN bool_or(f.net_key IS NULL) THEN 1 ELSE 0 END
    INTO v_n, v_numbers, v_nets
    FROM otp.fail_log f WHERE f.at > v_now - interval '10 minutes'
     -- 072: not the fails logged while their network was paused (its 15 min had begun)
     AND NOT EXISTS (SELECT 1 FROM otp.network_pause np
                      WHERE np.net_key = f.net_key
                        AND f.at > np.paused_until - interval '15 minutes'
                        AND f.at < np.paused_until);
  -- 068 (security review 30-11): made-up numbers from a few networks used to pause new-device
  -- login for everyone. Now each network in the window is refused for 15 min instead; only
  -- 50 numbers from 10 networks still pause everyone. All numbers count, registered or not, so
  -- the breaker says nothing about which numbers are registered.
  IF v_numbers > 10 AND v_nets >= 3 THEN
    WITH paused AS (
      INSERT INTO otp.network_pause AS np (net_key, paused_until)
      SELECT DISTINCT f.net_key, v_now + interval '15 minutes'
        FROM otp.fail_log f
       WHERE f.at > v_now - interval '10 minutes' AND f.net_key IS NOT NULL
      ON CONFLICT (net_key) DO UPDATE SET paused_until = EXCLUDED.paused_until
       WHERE np.paused_until <= v_now
      RETURNING 1)
    SELECT count(*) INTO v_paused FROM paused;
    IF v_paused > 0 AND NOT EXISTS (
         SELECT 1 FROM audit.alert a
          WHERE a.code = 'otp_spray_breaker' AND a.at > v_now - interval '15 minutes') THEN
      INSERT INTO audit.alert (severity, code, detail)
      VALUES (1, 'otp_spray_breaker',
              pg_catalog.jsonb_build_object('fails10m', v_n, 'numbers10m', v_numbers,
                                            'networks10m', v_nets));
    END IF;
  END IF;
  IF v_numbers >= 50 AND v_nets >= 10 THEN
    UPDATE auth.login_control lc
       SET otp_paused_until = v_now + interval '15 minutes', pause_reason = 'otp_spray_breaker'
     WHERE lc.id = 1 AND (lc.otp_paused_until IS NULL OR lc.otp_paused_until <= v_now);
    IF FOUND THEN
      INSERT INTO audit.alert (severity, code, detail)
      VALUES (1, 'otp_spray_breaker_global',
              pg_catalog.jsonb_build_object('fails10m', v_n, 'numbers10m', v_numbers,
                                            'networks10m', v_nets));
    END IF;
  END IF;

  RETURN QUERY SELECT 'wrong'::text, NULL::uuid, v_ch.tries_left;
END
$$;

-- ---------------------------------------------------------------- verify_otp_login (011 + 072)
-- Same as 011, plus the Retry-After of 'limited' (072).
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
  ELSIF v_outcome = 'limited' THEN
    -- 072: the pause of the network the code was asked for from (the binding is a random secret)
    SELECT np.paused_until INTO v_until FROM otp.challenge c
      JOIN otp.network_pause np ON np.net_key = c.net_key
     WHERE c.mobile = p_mobile AND c.binding_hash = p_binding AND np.paused_until > pg_catalog.now()
     ORDER BY c.created_at DESC LIMIT 1;
    IF v_until IS NOT NULL THEN v_retry := auth.otp_retry_after(v_until, interval '0'); END IF;
  END IF;

  RETURN QUERY SELECT v_outcome, v_person, v_tries, v_device, v_retry;
END
$$;

