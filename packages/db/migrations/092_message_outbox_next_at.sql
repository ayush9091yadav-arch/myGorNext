-- 092: spaced retries for login and provisioning notices. Until now the worker retried a failed
-- notice on every 5-second run, so five tries were used up in about 25 seconds and a short Meta or
-- SMTP outage lost the notice for good. next_at holds the earliest time of the next try (null: due
-- now); the worker sets it after each failure (1, 5, 30, 60 minutes). 001-091 are untouched;
-- additive only. The existing grants (portal_sync SELECT, UPDATE) cover the column; it holds a
-- time only, so no row-level security is involved (the table has no firm_id).
ALTER TABLE auth.message_outbox ADD COLUMN next_at timestamptz;
