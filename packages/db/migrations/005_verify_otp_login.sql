-- Partner portal: the login API's verify call. 001-004 are immutable; this is additive.
--
-- auth.verify_otp_login wraps auth.verify_otp in the same transaction and adds:
--   device_id     the trusted device of the code's lane (otp.challenge.device_id, fixed when the
--                 code was requested), so the API never derives trust from the token sent at
--                 verify time; NULL for a new-device code.
--   retry_after_s for 'locked' (number lock) and 'paused' (login_control), like request_otp.
-- auth.verify_otp keeps its signature and grants (the db tests drive it directly).

CREATE FUNCTION auth.verify_otp_login(p_mobile text, p_binding bytea, p_code text, p_device_hash bytea)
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
    SELECT nl.locked_until INTO v_until FROM otp.number_lock nl WHERE nl.mobile = p_mobile;
    IF v_until IS NOT NULL THEN v_retry := auth.otp_retry_after(v_until, interval '0'); END IF;
  ELSIF v_outcome = 'paused' THEN
    SELECT lc.otp_paused_until INTO v_until FROM auth.login_control lc WHERE lc.id = 1;
    IF v_until IS NOT NULL THEN v_retry := auth.otp_retry_after(v_until, interval '0'); END IF;
  END IF;

  RETURN QUERY SELECT v_outcome, v_person, v_tries, v_device, v_retry;
END
$$;
REVOKE EXECUTE ON FUNCTION auth.verify_otp_login(text, bytea, text, bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION auth.verify_otp_login(text, bytea, text, bytea) TO portal_auth;
