-- 077: the erase reaches every copy of the person's mobile (security review 02-12-2026, finding M2;
-- Ruling 504 note of 02-12-2026). 001-076 are untouched; additive only.
--
-- After an approved deletion the full mobile stayed in three places:
--   core.wa_stop          the WhatsApp STOP list (kept for good),
--   core.wa_keyword_seen  the last STOP/START time per number (kept 8 days),
--   provisioning.quarantine  a quarantined Sales Connect user event (number, name, email).
--
-- The STOP is an opt-out, not profile data, and it must keep working (Ruling 504): a number that
-- said STOP gets no notification message, even when a new Partner User is later made on it. So the
-- erase MOVES the STOP to core.wa_stop_erased, keyed by a keyed one-way hash of the number
-- (HMAC-SHA256 with the database's own secret in otp.secret, which no service role can read), and
-- deletes the plain row. The number cannot be read back from the hash without that secret; the
-- opt-out still matches when the same number turns up again. A START from that number lifts it.

-- ---------------------------------------------------------------- the hashed STOP list
CREATE TABLE core.wa_stop_erased (
  mobile_hmac bytea PRIMARY KEY CHECK (length(mobile_hmac) = 32),
  stopped_at  timestamptz NOT NULL
);
-- No grant: read and written only by the SECURITY DEFINER functions below.

-- The key of a number in core.wa_stop_erased. Internal: no grant to any service role.
CREATE FUNCTION core.wa_number_hmac(p_mobile text) RETURNS bytea
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT otp.hmac(pg_catalog.convert_to('wa-stop|' || p_mobile, 'UTF8'), s.key, 'sha256')
    FROM otp.secret s WHERE s.id = 1
$$;
REVOKE ALL ON FUNCTION core.wa_number_hmac(text) FROM PUBLIC;

-- True when the number said STOP: on the plain list, or on the hashed list of erased people.
-- The worker's message sender asks this instead of reading core.wa_stop itself.
CREATE FUNCTION core.wa_stopped(p_mobile text) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF p_mobile IS NULL THEN
    RETURN false;
  END IF;
  IF EXISTS (SELECT 1 FROM core.wa_stop s WHERE s.mobile = p_mobile) THEN
    RETURN true;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM core.wa_stop_erased) THEN
    RETURN false;
  END IF;
  RETURN EXISTS (SELECT 1 FROM core.wa_stop_erased e
                  WHERE e.mobile_hmac = core.wa_number_hmac(p_mobile));
END
$$;
REVOKE ALL ON FUNCTION core.wa_stopped(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION core.wa_stopped(text) TO portal_sync;

-- ---------------------------------------------------------------- STOP / START (026, plus the hashed list)
-- As 026 (Ruling 199). A START also lifts a STOP that an erase moved to the hashed list.
CREATE OR REPLACE FUNCTION core.record_wa_keyword(p_mobile text, p_stop boolean, p_at timestamptz)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_now timestamptz := pg_catalog.now();
BEGIN
  IF p_mobile IS NULL OR p_mobile !~ '^\+[1-9][0-9]{9,14}$' OR p_stop IS NULL OR p_at IS NULL THEN
    RETURN false;
  END IF;
  DELETE FROM core.wa_keyword_seen WHERE last_at < v_now - interval '8 days';
  IF p_at > v_now + interval '10 minutes' OR p_at < v_now - interval '8 days' THEN
    RETURN false;
  END IF;
  INSERT INTO core.wa_keyword_seen AS k (mobile, last_at) VALUES (p_mobile, p_at)
    ON CONFLICT (mobile) DO UPDATE SET last_at = EXCLUDED.last_at
      WHERE k.last_at < EXCLUDED.last_at OR (k.last_at = EXCLUDED.last_at AND p_stop);
  IF NOT FOUND THEN
    RETURN false;
  END IF;
  IF p_stop THEN
    INSERT INTO core.wa_stop (mobile, stopped_at) VALUES (p_mobile, p_at)
      ON CONFLICT (mobile) DO NOTHING;
  ELSE
    DELETE FROM core.wa_stop WHERE mobile = p_mobile;
    DELETE FROM core.wa_stop_erased WHERE mobile_hmac = core.wa_number_hmac(p_mobile);
  END IF;
  RETURN true;
END
$$;
REVOKE ALL ON FUNCTION core.record_wa_keyword(text, boolean, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION core.record_wa_keyword(text, boolean, timestamptz) TO portal_auth;

-- ---------------------------------------------------------------- erase the login data (076, extended)
-- As 076, and also: the STOP moves to the hashed list, the keyword time and any quarantined
-- provisioning event of the person (by personRef or by number) are deleted. p_ref is the person's
-- Partner User name; a call without it (076's two arguments) still clears everything by number.
DROP FUNCTION auth.erase_login_data(uuid, text);
CREATE FUNCTION auth.erase_login_data(p_person uuid, p_mobile text, p_ref text DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  DELETE FROM otp.challenge c WHERE c.mobile = p_mobile OR c.person_id = p_person;
  DELETE FROM otp.request_log r WHERE r.mobile = p_mobile;
  DELETE FROM otp.fail_log f WHERE f.mobile = p_mobile;
  DELETE FROM otp.number_lock nl WHERE nl.mobile = p_mobile;
  DELETE FROM otp.burnt_code b WHERE b.mobile = p_mobile;
  DELETE FROM otp.lock_log l WHERE l.mobile = p_mobile;
  DELETE FROM auth.message_outbox o WHERE o.person_id = p_person;

  INSERT INTO core.wa_stop_erased (mobile_hmac, stopped_at)
    SELECT core.wa_number_hmac(s.mobile), s.stopped_at FROM core.wa_stop s WHERE s.mobile = p_mobile
    ON CONFLICT (mobile_hmac) DO NOTHING;
  DELETE FROM core.wa_stop s WHERE s.mobile = p_mobile;
  DELETE FROM core.wa_keyword_seen k WHERE k.mobile = p_mobile;
  DELETE FROM provisioning.quarantine q
   WHERE q.body ->> 'mobile' = p_mobile
      OR (p_ref IS NOT NULL AND q.body ->> 'personRef' = p_ref);
END
$$;
REVOKE ALL ON FUNCTION auth.erase_login_data(uuid, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION auth.erase_login_data(uuid, text, text) TO portal_sync;
