-- Partner portal: deleting a trusted device voids its live trusted-device OTP codes.
-- 001-003 are immutable; this is additive.
--
-- otp.challenge.device_id is ON DELETE SET NULL (002). Without this trigger, deleting a device
-- (log out this device, the 4th-device eviction, the 90-day purge, a person delete) would turn
-- its live trusted-device code into a new-device code, verifiable without the device token.
-- The trigger runs in the deleting statement's transaction, before the FK action, on every
-- delete path, whichever role deletes. Used and void codes are left as they are.

CREATE FUNCTION auth.void_device_otp() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  UPDATE otp.challenge c SET status = 'void'
   WHERE c.device_id = OLD.id AND c.status = 'live';
  RETURN OLD;
END
$$;
REVOKE EXECUTE ON FUNCTION auth.void_device_otp() FROM PUBLIC;

CREATE TRIGGER void_device_otp BEFORE DELETE ON auth.trusted_device
  FOR EACH ROW EXECUTE FUNCTION auth.void_device_otp();
