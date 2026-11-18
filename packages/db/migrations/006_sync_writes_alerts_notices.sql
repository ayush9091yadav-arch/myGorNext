-- Partner portal: portal_sync raises alerts and writes notices. 001-005 are immutable; this is additive.
--
-- audit.alert:         the worker alerts when an outbox message fails 5 times; the provisioning
--                      receiver alerts on quarantine, mass blocks and a missing status list.
-- auth.message_outbox: the provisioning receiver queues notices to firm Owners and old contacts.
-- portal_sync still cannot DELETE either table (002 granted SELECT and UPDATE only).

GRANT INSERT ON audit.alert, auth.message_outbox TO portal_sync;
GRANT USAGE ON SEQUENCE audit.alert_id_seq, auth.message_outbox_id_seq TO portal_sync;
