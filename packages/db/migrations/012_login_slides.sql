-- Partner portal: the login slides GroNext sets (Ruling 46, Task 12c). 001-011 are immutable;
-- this is additive.
--
-- GET /v1/public/login-slides (public, pre-login) serves the active rows, ordered. The admin
-- CLI (slides:set / slides:disable, as portal_sync) writes them. The full rules (https on the
-- configured CDN origin only, PNG/WebP/JPEG, the pilot's alt-text rule) live in
-- @mygronext/shared slideProblem(): the CLI applies them on write and the API again on read,
-- because the CDN origin and the pilot flag are configuration. The checks here are only the
-- floor that holds whatever writes the table. Rows are disabled, never deleted (history).

CREATE SCHEMA content;

CREATE TABLE content.login_slide (
  sort_order smallint PRIMARY KEY CHECK (sort_order BETWEEN 1 AND 5),
  image_url  text NOT NULL CHECK (image_url LIKE 'https://%' AND length(image_url) <= 2048),
  alt        text NOT NULL CHECK (btrim(alt) <> '' AND length(alt) <= 200),
  active     boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now()
);

GRANT USAGE ON SCHEMA content TO portal_api, portal_sync;
GRANT SELECT ON content.login_slide TO portal_api;
GRANT SELECT, INSERT, UPDATE ON content.login_slide TO portal_sync;
