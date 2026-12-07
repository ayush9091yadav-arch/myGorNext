-- 093: when a login code was handed to WhatsApp. otp.challenge had created_at but no sent time,
-- so the wait between "Get code" and the message could not be measured (login speed review,
-- 07-12-2026). sent_at is set by the worker right after the provider accepted the message
-- (auth.mark_otp_sent); it is a time only, never the code. 001-092 are untouched; additive only.
-- otp.challenge is not reachable by any web role (the login functions are SECURITY DEFINER), so no
-- row-level security applies.
ALTER TABLE otp.challenge ADD COLUMN sent_at timestamptz;

CREATE FUNCTION auth.mark_otp_sent(p_challenge uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  UPDATE otp.challenge c SET sent_at = pg_catalog.now()
   WHERE c.id = p_challenge AND c.send_state = 'sent' AND c.sent_at IS NULL;
  RETURN FOUND;
END
$$;

REVOKE EXECUTE ON FUNCTION auth.mark_otp_sent(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION auth.mark_otp_sent(uuid) TO portal_sync;
