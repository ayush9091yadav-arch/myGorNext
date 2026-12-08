-- 097 Device info (push reach, owner 08-12-2026): what each trusted device last told the API about
-- its app build and its notification state, so staff can see which stores can get push and why
-- not. Additive only: one new table, nothing existing changes.
--
-- Written as 094 on feat/push-reach; renumbered 097 when merged into release/next after the
-- finance logos (094), brand login (095) and partner activity (096) migrations.
--
-- One row per trusted device (the app reports on start and when it comes to the front). The
-- values are what the phone says: they are for staff reports only and never decide access,
-- security or what is sent. Every text is length-checked here as well as in the API. There is no
-- firm_id (the table hangs off a person's device, as auth.push_subscription does), so no
-- row-level security; no web role can read it.
CREATE TABLE auth.device_info (
  device_id       uuid PRIMARY KEY REFERENCES auth.trusted_device (id) ON DELETE CASCADE,
  app_version     text NOT NULL CHECK (app_version ~ '^[0-9]{1,4}(\.[0-9]{1,4}){1,3}$'),
  build           text CHECK (build ~ '^[A-Za-z0-9._-]{1,20}$'),
  update_id       text CHECK (update_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'),
  runtime_version text CHECK (runtime_version ~ '^[A-Za-z0-9._-]{1,40}$'),
  os              text NOT NULL CHECK (os IN ('ios', 'android')),
  os_version      text CHECK (os_version ~ '^[A-Za-z0-9._ -]{1,30}$'),
  push_capable    boolean NOT NULL,
  push_permission text NOT NULL CHECK (push_permission IN ('granted', 'denied', 'undetermined', 'unknown')),
  reported_at     timestamptz NOT NULL DEFAULT now()
);

REVOKE ALL ON auth.device_info FROM PUBLIC, portal_api, portal_auth, portal_sync;
-- The API writes its own session's device only (the repo names it); SELECT of the key is what
-- ON CONFLICT needs, and the skip-if-unchanged test reads the values.
GRANT SELECT, INSERT, UPDATE ON auth.device_info TO portal_auth;
-- The admin report reads it; the worker never writes it.
GRANT SELECT ON auth.device_info TO portal_sync;
