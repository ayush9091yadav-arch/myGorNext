-- Plan 10 review (Rulings 198-207). 001-025 are immutable; additive only.

-- ---------------------------------------------------------------- STOP in message order (Ruling 199)
-- Meta delivers a webhook event again when it was not answered, for up to 7 days and in any
-- order, and a signed body can be replayed. So a keyword counts only when its message is newer
-- than the last one applied for that number: an older START can never undo a later STOP. The
-- time of the last keyword is kept here for 8 days only (an older event is refused anyway).
CREATE TABLE core.wa_keyword_seen (
  mobile  text PRIMARY KEY CHECK (mobile ~ '^\+[1-9][0-9]{9,14}$'),
  last_at timestamptz NOT NULL
);
-- No grant: read and written only by core.record_wa_keyword().

DROP FUNCTION core.record_wa_keyword(text, boolean);

-- p_at = the message's own time (Meta's `timestamp`). True when the keyword was applied.
-- Ignored: a malformed number, no time, a time over 10 minutes ahead or over 8 days old, and a
-- message not newer than the last one applied (at the same second, STOP wins).
CREATE FUNCTION core.record_wa_keyword(p_mobile text, p_stop boolean, p_at timestamptz)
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
  END IF;
  RETURN true;
END
$$;
REVOKE ALL ON FUNCTION core.record_wa_keyword(text, boolean, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION core.record_wa_keyword(text, boolean, timestamptz) TO portal_auth;

-- ---------------------------------------------------------------- a baseline per feed (Ruling 201)
-- Offers and launches each get their own silent baseline, recorded on the first run that sees
-- that feed FRESH. A feed that was stale or not yet loaded on the worker's first run would
-- otherwise announce everything it holds the day it turns up. Left NULL for a database that
-- already ran 025: the next fresh run records what exists and announces nothing.
ALTER TABLE core.notify_global_state
  ADD COLUMN offers_baseline_at   timestamptz,
  ADD COLUMN launches_baseline_at timestamptz;

-- ---------------------------------------------------------------- deliveries start day (Ruling 202)
-- The IST day delivery notices started for the firm: NULL while the delivery source is off. Only
-- a dispatch or delivery dated on or after it notifies, so switching deliveries on never
-- announces the week before, whatever order the delivery sync and the deriver run in.
ALTER TABLE core.notify_firm_state ADD COLUMN deliveries_from date;
