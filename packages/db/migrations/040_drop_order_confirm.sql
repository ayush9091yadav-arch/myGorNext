-- 040: owner 23-11-2026 (Ruling 372): placing an order never asks for a code; Ruling 250 is
-- undone. 001-037 are untouched; numbered 040 because 038 (document ship-to) is taken on another
-- branch and 039 is left free. Independent of 038.
--
-- Drops the order confirmation code (028): its five functions and auth.order_confirm. The
-- per-order and per-day value limits stay (they live in the API). dealer.order_request keeps its
-- confirmed_by_code column for the orders placed before; new orders store false.

-- Retention: body copied from 028 without the confirmation codes (the table goes below).
CREATE OR REPLACE FUNCTION auth.purge_login_records() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_now timestamptz := pg_catalog.now();
BEGIN
  DELETE FROM otp.challenge c WHERE c.created_at < v_now - interval '24 hours';
  DELETE FROM otp.request_log r WHERE r.at < v_now - interval '24 hours';
  DELETE FROM otp.fail_log f WHERE f.at < v_now - interval '24 hours';
  DELETE FROM otp.number_lock nl WHERE nl.locked_until < v_now;
  DELETE FROM otp.burnt_code b WHERE b.at < v_now - interval '24 hours';
  DELETE FROM auth.trusted_device d WHERE d.last_used_at < v_now - interval '90 days';
  DELETE FROM auth.message_outbox o WHERE o.sent_at < v_now - interval '30 days';
END
$$;

DROP FUNCTION auth.request_order_confirm(uuid, uuid, uuid, text);
DROP FUNCTION auth.claim_order_confirm_sends(int);
DROP FUNCTION auth.set_order_confirm_code(uuid, text);
DROP FUNCTION auth.fail_order_confirm_send(uuid);
DROP FUNCTION auth.verify_order_confirm(uuid, uuid, uuid, text, text);
DROP TABLE auth.order_confirm;
