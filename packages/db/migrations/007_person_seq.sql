-- Partner portal, Ruling 49: provisioning signs a person out only when their access changes.
-- 001-006 are immutable; this is additive.
--
-- 1. The per-person provisioning seq moves to provisioning.person_seq. auth.person.provision_seq
--    lived on the person row, where the person_guard trigger forces a version bump (which ends
--    every session) on any change, so even an identical resend signed the person out. The old
--    column is copied here and no longer written; it is left in place (read by nothing).
-- 2. provisioning.membership_block records each block that provisioning applies, so a held
--    Owner change can also tell Owners who were blocked shortly before (review Task 10 I2).
-- 3. person_guard exempts display_name: a name is not access.

CREATE TABLE provisioning.person_seq (
  person_ref text PRIMARY KEY,
  seq        bigint NOT NULL CHECK (seq > 0)
);
INSERT INTO provisioning.person_seq (person_ref, seq)
SELECT p.ext_ref, p.provision_seq FROM auth.person p
 WHERE p.ext_ref IS NOT NULL AND p.provision_seq > 0;
GRANT SELECT, INSERT, UPDATE ON provisioning.person_seq TO portal_sync;

CREATE TABLE provisioning.membership_block (
  person_id uuid NOT NULL REFERENCES auth.person (id) ON DELETE CASCADE,
  firm_id   uuid NOT NULL REFERENCES core.firm (id) ON DELETE CASCADE,
  role      text NOT NULL,
  at        timestamptz NOT NULL
);
CREATE INDEX membership_block_firm ON provisioning.membership_block (firm_id, at);
GRANT SELECT, INSERT ON provisioning.membership_block TO portal_sync;

CREATE OR REPLACE FUNCTION auth.person_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  exempt CONSTANT text[] := ARRAY['privacy_version', 'privacy_accepted_at', 'last_login_at',
                                  'updated_at', 'display_name'];
BEGIN
  NEW.updated_at := pg_catalog.now();
  IF (pg_catalog.to_jsonb(NEW) - exempt) IS DISTINCT FROM (pg_catalog.to_jsonb(OLD) - exempt)
     AND NEW.version <= OLD.version THEN
    RAISE EXCEPTION 'version must increase' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
