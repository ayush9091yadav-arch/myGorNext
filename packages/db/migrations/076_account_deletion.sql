-- 076: "Delete my account" (Rulings 501-510; docs/account-deletion-contract.md).
-- 001-074 are untouched; additive only (075 is taken on another branch).
--
-- A partner person asks for their login to be deleted. The request is a row of auth.deletion_request
-- (person-level, not firm-level: no dealer RLS), written by the API (portal_auth) after a fresh code,
-- and it is the outbox of the signed push to Sales Connect (push_* columns, portal_sync only). GroNext
-- decides there; the status pull brings the decision back; on approval the worker erases the person
-- (the tombstone below) and keeps the firm's business records.

-- ---------------------------------------------------------------- the tombstone
-- An erased person keeps only the row: ext_ref (the Partner User name), erased_at, a placeholder mobile
-- (the column is NOT NULL UNIQUE; `erased:<id>` is never an E.164 number, so no login can match it) and
-- the name the firm's orders show ('Former user'). Orders and order help keep person_id.
ALTER TABLE auth.person ADD COLUMN erased_at timestamptz;

-- Once erased, always erased: the row cannot be given a contact, an active status or no erased_at again.
CREATE FUNCTION auth.person_erased_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF OLD.erased_at IS NOT NULL AND (
       NEW.erased_at IS DISTINCT FROM OLD.erased_at OR NEW.status <> 'blocked'
       OR NEW.mobile <> OLD.mobile OR NEW.email IS NOT NULL
       OR NEW.display_name <> OLD.display_name OR NEW.ext_ref IS DISTINCT FROM OLD.ext_ref) THEN
    RAISE EXCEPTION 'an erased person cannot change' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
REVOKE EXECUTE ON FUNCTION auth.person_erased_guard() FROM PUBLIC;
CREATE TRIGGER person_erased_guard BEFORE UPDATE ON auth.person
  FOR EACH ROW EXECUTE FUNCTION auth.person_erased_guard();

-- ... and cannot join a firm again.
CREATE FUNCTION auth.membership_erased_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM auth.person p WHERE p.id = NEW.person_id AND p.erased_at IS NOT NULL) THEN
    RAISE EXCEPTION 'an erased person cannot join a firm' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
REVOKE EXECUTE ON FUNCTION auth.membership_erased_guard() FROM PUBLIC;
CREATE TRIGGER membership_erased_guard BEFORE INSERT OR UPDATE ON auth.membership
  FOR EACH ROW EXECUTE FUNCTION auth.membership_erased_guard();

-- ---------------------------------------------------------------- the request
CREATE TABLE auth.deletion_request (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  person_id         uuid NOT NULL REFERENCES auth.person (id) ON DELETE CASCADE,
  -- The Partner User name (provisioning personRef) at request time; never empty (no ref, no request).
  person_ref        text NOT NULL CHECK (length(person_ref) BETWEEN 1 AND 64),
  -- Snapshots for the push (cleared when the person is erased).
  name              text NOT NULL CHECK (length(name) BETWEEN 1 AND 140),
  mobile_last4      text NOT NULL CHECK (mobile_last4 ~ '^[0-9]{4}$'),
  firms             jsonb NOT NULL CHECK (jsonb_typeof(firms) = 'array'
                                          AND jsonb_array_length(firms) BETWEEN 0 AND 10),
  last_owner_of     text[] NOT NULL DEFAULT '{}',
  source            text NOT NULL CHECK (source IN ('app', 'web')),
  -- The partner's optional plain-text note, cleaned by the API (1-500 characters).
  note              text CHECK (length(note) BETWEEN 1 AND 1000),
  status            text NOT NULL DEFAULT 'requested'
                    CHECK (status IN ('requested', 'in_review', 'rejected', 'approved', 'cancelled')),
  status_at         timestamptz NOT NULL DEFAULT now(),
  -- GroNext's words on a rejection (and only then).
  partner_reason    text CHECK (length(partner_reason) BETWEEN 1 AND 1000),
  created_at        timestamptz NOT NULL DEFAULT now(),
  -- The in-app notice: a rejection is "unseen" until the partner opens the request.
  notice_seen_at    timestamptz,
  -- The partner pressed Cancel; the worker tells Sales Connect (or withdraws it unsent).
  cancel_requested_at timestamptz,
  cancel_tries      int NOT NULL DEFAULT 0 CHECK (cancel_tries >= 0),
  cancel_next_at    timestamptz NOT NULL DEFAULT now(),
  -- The push (worker): pending -> sent (acknowledged, sc_name set), refused, or withdrawn (cancelled
  -- before it was ever sent).
  push_state        text NOT NULL DEFAULT 'pending'
                    CHECK (push_state IN ('pending', 'sent', 'refused', 'withdrawn')),
  push_tries        int NOT NULL DEFAULT 0 CHECK (push_tries >= 0),
  next_push_at      timestamptz NOT NULL DEFAULT now(),
  pushed_at         timestamptz,
  sc_name           text CHECK (length(sc_name) BETWEEN 1 AND 64),
  status_checked_at timestamptz,
  CHECK ((push_state = 'sent') = (sc_name IS NOT NULL AND pushed_at IS NOT NULL)),
  CHECK ((status = 'rejected') = (partner_reason IS NOT NULL))
);
-- One open request per person, held by the database (two taps cannot make two). A request Sales
-- Connect refused for good (push_state 'refused': "Not received by GroNext") is not open: the person
-- may ask again.
CREATE UNIQUE INDEX deletion_request_one_open ON auth.deletion_request (person_id)
  WHERE status IN ('requested', 'in_review') AND push_state <> 'refused';
CREATE INDEX deletion_request_person_idx ON auth.deletion_request (person_id, created_at DESC);
CREATE INDEX deletion_request_push_idx ON auth.deletion_request (next_push_at)
  WHERE push_state = 'pending';
CREATE INDEX deletion_request_follow_idx ON auth.deletion_request (status_checked_at NULLS FIRST)
  WHERE push_state = 'sent' AND status IN ('requested', 'in_review');

-- The API (portal_auth) writes the request and the Cancel press, and reads its own; the status, the
-- times and the push columns are the worker's (portal_sync) or the database's defaults.
GRANT SELECT ON auth.deletion_request TO portal_auth;
GRANT INSERT (person_id, person_ref, name, mobile_last4, firms, last_owner_of, source, note)
  ON auth.deletion_request TO portal_auth;
GRANT UPDATE (cancel_requested_at, notice_seen_at) ON auth.deletion_request TO portal_auth;

GRANT SELECT, DELETE,
  UPDATE (status, status_at, partner_reason, push_state, push_tries, next_push_at, pushed_at, sc_name,
          status_checked_at, cancel_requested_at, cancel_tries, cancel_next_at,
          name, mobile_last4, firms, last_owner_of, note)
  ON auth.deletion_request TO portal_sync;

-- ---------------------------------------------------------------- erase the login history
-- The sign-in history and the message queue are not reachable by any role (otp schema; the outbox has
-- no DELETE for the worker): the erase reaches them through this one function, for one person.
CREATE FUNCTION auth.erase_login_data(p_person uuid, p_mobile text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  DELETE FROM otp.challenge c WHERE c.mobile = p_mobile OR c.person_id = p_person;
  DELETE FROM otp.request_log r WHERE r.mobile = p_mobile;
  DELETE FROM otp.fail_log f WHERE f.mobile = p_mobile;
  DELETE FROM otp.number_lock nl WHERE nl.mobile = p_mobile;
  DELETE FROM otp.burnt_code b WHERE b.mobile = p_mobile;
  DELETE FROM otp.lock_log l WHERE l.mobile = p_mobile;
  DELETE FROM auth.message_outbox o WHERE o.person_id = p_person;
END
$$;
REVOKE ALL ON FUNCTION auth.erase_login_data(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION auth.erase_login_data(uuid, text) TO portal_sync;
