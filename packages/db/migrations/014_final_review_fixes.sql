-- 014: final review fix wave (Ruling 64b). 001-013 are untouched.
--
-- Security I1: auth.verify_otp answers `expired` and voids the challenge when the person's current
--   mobile is not the number the code was asked for (a contact change applied in between).
-- Security M1 and code M4: auth.fail_otp_send keeps the challenge live and only marks the send
--   failed, and only while it is live. A registered number whose send failed then answers `wrong`
--   to any guess, exactly as an unregistered one (its code_hmac is still empty), and a used code is
--   never rewritten.
-- Security I2: portal_auth loses its free INSERT on auth.message_outbox. It queues login alerts
--   only through auth.queue_login_alert, which writes kind `login_alert` for one person, keeps the
--   device label and city to plain short text, and caps alerts at 10 per person and 500 overall in
--   24 h (beyond that: dropped, with one severity-1 alert per person or overall per 24 h). The
--   worker checks the label against the fixed vocabulary again before sending.
-- Security M2: adding or removing a trusted device notifies person_changed, so every API replica
--   drops its cached device list at once; the session guard refuses a session whose device is gone.

-- ---------------------------------------------------------------- verify_otp (013 + I1)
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

-- ---------------------------------------------------------------- fail_otp_send (003 + M1, M4)
CREATE OR REPLACE FUNCTION auth.fail_otp_send(p_challenge uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  UPDATE otp.challenge c SET send_state = 'failed'
   WHERE c.id = p_challenge AND c.status = 'live';
END
$$;

-- ---------------------------------------------------------------- login alerts (I2)
REVOKE INSERT ON auth.message_outbox FROM portal_auth;
REVOKE USAGE ON SEQUENCE auth.message_outbox_id_seq FROM portal_auth;

CREATE FUNCTION auth.queue_login_alert(p_person uuid, p_label text, p_city text, p_at timestamptz)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_now   timestamptz := pg_catalog.now();
  v_label text := p_label;
  v_city  text := p_city;
  v_n     bigint;
BEGIN
  -- Short plain text only; the worker also checks the label against the fixed vocabulary.
  IF v_label IS NULL OR v_label !~ '^[A-Za-z]+( [A-Za-z]+){0,4}$' OR length(v_label) > 40 THEN
    v_label := 'Unknown device';
  END IF;
  IF v_city IS NOT NULL AND (v_city !~ '^[[:alpha:]][[:alpha:] .-]*$' OR length(v_city) > 40) THEN
    v_city := NULL;
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('mygronext.login_alert'));
  SELECT count(*) INTO v_n FROM auth.message_outbox o
   WHERE o.kind = 'login_alert' AND o.created_at > v_now - interval '24 hours';
  IF v_n >= 500 THEN
    IF NOT EXISTS (SELECT 1 FROM audit.alert a WHERE a.code = 'login_alert_cap'
                    AND a.detail->>'scope' = 'all' AND a.at > v_now - interval '24 hours') THEN
      INSERT INTO audit.alert (severity, code, detail)
      VALUES (1, 'login_alert_cap', pg_catalog.jsonb_build_object('scope', 'all', 'count24h', v_n));
    END IF;
    RETURN false;
  END IF;
  SELECT count(*) INTO v_n FROM auth.message_outbox o
   WHERE o.kind = 'login_alert' AND o.person_id = p_person
     AND o.created_at > v_now - interval '24 hours';
  IF v_n >= 10 THEN
    IF NOT EXISTS (SELECT 1 FROM audit.alert a WHERE a.code = 'login_alert_cap'
                    AND a.detail->>'personId' = p_person::text
                    AND a.at > v_now - interval '24 hours') THEN
      INSERT INTO audit.alert (severity, code, detail)
      VALUES (1, 'login_alert_cap',
              pg_catalog.jsonb_build_object('scope', 'person', 'personId', p_person, 'count24h', v_n));
    END IF;
    RETURN false;
  END IF;

  INSERT INTO auth.message_outbox (kind, person_id, params)
  VALUES ('login_alert', p_person,
          pg_catalog.jsonb_build_object('deviceLabel', v_label, 'city', v_city,
                                        'at', pg_catalog.to_char(p_at AT TIME ZONE 'UTC',
                                                                 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')));
  RETURN true;
END
$$;
REVOKE EXECUTE ON FUNCTION auth.queue_login_alert(uuid, text, text, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION auth.queue_login_alert(uuid, text, text, timestamptz) TO portal_auth;

-- ---------------------------------------------------------------- device changes notify (M2)
CREATE FUNCTION auth.notify_device_changed() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM pg_catalog.pg_notify('person_changed',
    (CASE WHEN TG_OP = 'DELETE' THEN OLD.person_id ELSE NEW.person_id END)::text);
  RETURN NULL;
END
$$;
CREATE TRIGGER device_changed AFTER INSERT OR DELETE ON auth.trusted_device
  FOR EACH ROW EXECUTE FUNCTION auth.notify_device_changed();
