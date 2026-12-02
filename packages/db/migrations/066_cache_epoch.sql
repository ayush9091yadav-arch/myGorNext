-- Ruling 455 (owner 28-11-2026: "show from admin"): the admin clears every partner's cache.
-- `admin cache:clear-everyone` raises cache_epoch; each session's next GET /v1/me that has not
-- seen the new value tells its browser (Clear-Site-Data "cache") or app to drop its copies.
-- 0 = never asked. The table grants of 002 cover the column: portal_auth reads it (the API),
-- portal_sync updates it (the admin CLI).
ALTER TABLE auth.login_control
  ADD COLUMN cache_epoch integer NOT NULL DEFAULT 0 CHECK (cache_epoch >= 0);
