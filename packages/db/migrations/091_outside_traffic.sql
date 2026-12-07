-- 091: "no outside visitors" alert (incident 07-12-2026: no request from the internet reached the
-- R440 from 20:36 to 22:25 IST while every internal check stayed green). 001-090 are untouched;
-- additive only.
--
-- audit.outside_traffic holds one row per minute: how many requests that came from outside the
-- office network (client address not private or loopback) the API served in that minute. Each
-- API copy counts in memory and adds its count about every 30 seconds, so there is no database
-- write per request. The count is a number only: no address, no person, no store, so no
-- row-level security. The worker reads it every 5 minutes (alert no_outside_traffic) and deletes
-- rows older than 3 days.
CREATE TABLE audit.outside_traffic (
  minute timestamptz PRIMARY KEY CHECK (minute = date_trunc('minute', minute)),
  n      integer NOT NULL CHECK (n > 0)
);
GRANT SELECT, INSERT, UPDATE ON audit.outside_traffic TO portal_api;
GRANT SELECT, DELETE ON audit.outside_traffic TO portal_sync;
