-- Security review 30-11 (hardening). Numbered 069 to leave room for a parallel branch's 068.

-- ---------------------------------------------------------------- firm deactivation notify
-- Switching a firm off (or on) notifies person_changed for every person with a membership in
-- it, so each API replica evicts them at once instead of after the 15 s cache. Mirrors
-- auth.notify_person_changed (001): SECURITY INVOKER, the writer (portal_sync) reads
-- auth.membership already.
CREATE FUNCTION core.notify_firm_changed() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  p uuid;
BEGIN
  IF OLD.active IS DISTINCT FROM NEW.active THEN
    FOR p IN SELECT DISTINCT m.person_id FROM auth.membership m WHERE m.firm_id = NEW.id LOOP
      PERFORM pg_catalog.pg_notify('person_changed', p::text);
    END LOOP;
  END IF;
  RETURN NULL;
END
$$;
REVOKE EXECUTE ON FUNCTION core.notify_firm_changed() FROM PUBLIC;
CREATE TRIGGER firm_changed AFTER UPDATE OF active ON core.firm
  FOR EACH ROW EXECUTE FUNCTION core.notify_firm_changed();
