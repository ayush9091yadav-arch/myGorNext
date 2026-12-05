-- 081: GroNext staff switch message alerts off or on for one WhatsApp number (Ruling 531).
-- The Meta STOP/START webhook is gone; a person asks by an issue and staff run
-- `admin whatsapp-alerts stop|start <mobile>` (portal_sync). 001-080 are untouched; additive only.
-- The state is the same one the webhook set: core.wa_stop (the sender asks core.wa_stopped, 077),
-- and a START also lifts a STOP that an erase moved to the hashed list core.wa_stop_erased.
-- core.record_wa_keyword stays (message-order rules, no caller in the API any more); this staff
-- function ignores message order: the latest staff action always wins.
CREATE FUNCTION core.staff_set_wa_stop(p_mobile text, p_stop boolean)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_changed boolean;
BEGIN
  IF p_mobile IS NULL OR p_mobile !~ '^\+[1-9][0-9]{9,14}$' OR p_stop IS NULL THEN
    RETURN false;
  END IF;
  v_changed := core.wa_stopped(p_mobile) IS DISTINCT FROM p_stop;
  IF p_stop THEN
    INSERT INTO core.wa_stop (mobile, stopped_at) VALUES (p_mobile, pg_catalog.now())
      ON CONFLICT (mobile) DO NOTHING;
    RETURN v_changed;
  END IF;
  DELETE FROM core.wa_stop WHERE mobile = p_mobile;
  DELETE FROM core.wa_stop_erased WHERE mobile_hmac = core.wa_number_hmac(p_mobile);
  RETURN v_changed;
END
$$;
REVOKE ALL ON FUNCTION core.staff_set_wa_stop(text, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION core.staff_set_wa_stop(text, boolean) TO portal_sync;
