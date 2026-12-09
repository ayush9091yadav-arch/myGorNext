-- 099 Device info: the phone's maker and model (owner 09-12-2026, "why is devices showing app for
-- all"). Staff saw every app device as "app (app)" with no phone name. The app now also reports
-- the maker and model JavaScript can read (Android: Manufacturer and Model; iOS: Apple and
-- iPhone/iPad). Additive only: two nullable columns, nothing existing changes, so the grants and
-- the (absent) row-level security of auth.device_info (097) cover them. Older apps leave them null.
ALTER TABLE auth.device_info
  ADD COLUMN maker text CHECK (maker ~ '^[A-Za-z0-9._ +()/-]{1,30}$'),
  ADD COLUMN model text CHECK (model ~ '^[A-Za-z0-9._ +()/-]{1,40}$');
