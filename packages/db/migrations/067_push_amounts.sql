-- Ruling 457 (owner 27-11-2026, amends 318 for push only): "Show amounts in notifications".
-- Off by default; the worker reads it at send time, the API writes it with the other settings.
ALTER TABLE dealer.notify_pref ADD COLUMN push_amounts boolean NOT NULL DEFAULT false;

GRANT INSERT (push_amounts), UPDATE (push_amounts) ON dealer.notify_pref TO portal_api;
-- portal_sync already has SELECT on the whole table (025).
