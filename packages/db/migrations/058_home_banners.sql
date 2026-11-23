-- myGroNext: the Home banners GroNext sets (Ruling 419), the login slides' way (Ruling 46,
-- migration 012). Additive.
--
-- GET /v1/catalogue/home/hero serves the live rows for the firm, in slot order. The admin CLI
-- (banners:set / banners:disable, as portal_sync) writes them. The full rules (a picture on the
-- configured CDN origin or a catalogue item's photo, the pilot's word rule, a known target)
-- live in @mygronext/shared bannerProblem(): the CLI applies them on write and the API again on
-- read. The checks here are only the floor. Rows are disabled, never deleted (history).

CREATE TABLE content.home_banner (
  slot        smallint PRIMARY KEY CHECK (slot BETWEEN 1 AND 8),
  headline    text NOT NULL CHECK (btrim(headline) <> '' AND length(headline) <= 60),
  sub         text CHECK (sub IS NULL OR (btrim(sub) <> '' AND length(sub) <= 90)),
  image_url   text CHECK (image_url IS NULL OR (image_url LIKE 'https://%' AND length(image_url) <= 2048)),
  photo_item  text CHECK (photo_item IS NULL OR photo_item ~ '^[A-Za-z0-9._-]{1,40}$'),
  target      text NOT NULL CHECK (length(target) <= 120),
  audience    text NOT NULL DEFAULT 'all' CHECK (audience IN ('all', 'IT', 'CE', 'SDA')),
  active_from date,
  active_to   date,
  active      boolean NOT NULL DEFAULT true,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  CHECK ((image_url IS NULL) <> (photo_item IS NULL)),
  CHECK (active_from IS NULL OR active_to IS NULL OR active_from <= active_to)
);

GRANT SELECT ON content.home_banner TO portal_api;
GRANT SELECT, INSERT, UPDATE ON content.home_banner TO portal_sync;

-- Two more client kinds, banner_view and banner_click, with a new subject type 'banner' (the
-- banner's id: m1..m8, offer-<brand>, new, bundles). ADDITIVE on purpose, as 045 and 053: several
-- branches redefine analytics.event's checks with their own lists, so this one reads what the
-- checks allow now and adds its own, keeping whatever an earlier migration added.
DO $$
DECLARE
  c record;
  kinds text[] := ARRAY['banner_view', 'banner_click'];
  subjects text[] := ARRAY['banner'];
  k text;
BEGIN
  FOR c IN SELECT conname, pg_catalog.pg_get_constraintdef(oid) AS def
             FROM pg_catalog.pg_constraint
            WHERE conrelid = 'analytics.event'::regclass AND contype = 'c'
              AND pg_catalog.pg_get_constraintdef(oid) LIKE '%session_resume%' LOOP
    FOR k IN SELECT m[1] FROM pg_catalog.regexp_matches(c.def, '''([a-z_]+)''', 'g') AS m LOOP
      IF NOT k = ANY (kinds) THEN
        kinds := kinds || k;
      END IF;
    END LOOP;
    EXECUTE format('ALTER TABLE analytics.event DROP CONSTRAINT %I', c.conname);
  END LOOP;
  FOR c IN SELECT conname, pg_catalog.pg_get_constraintdef(oid) AS def
             FROM pg_catalog.pg_constraint
            WHERE conrelid = 'analytics.event'::regclass AND contype = 'c'
              AND pg_catalog.pg_get_constraintdef(oid) LIKE '%''notification''%'
              AND pg_catalog.pg_get_constraintdef(oid) NOT LIKE '%session_resume%' LOOP
    FOR k IN SELECT m[1] FROM pg_catalog.regexp_matches(c.def, '''([a-z_]+)''', 'g') AS m LOOP
      IF NOT k = ANY (subjects) THEN
        subjects := subjects || k;
      END IF;
    END LOOP;
    EXECUTE format('ALTER TABLE analytics.event DROP CONSTRAINT %I', c.conname);
  END LOOP;
  -- IN lists of quoted literals, so the next additive migration can read them the same way.
  EXECUTE format('ALTER TABLE analytics.event ADD CONSTRAINT event_kind_check CHECK (kind IN (%s))',
    (SELECT pg_catalog.string_agg(pg_catalog.quote_literal(x), ', ') FROM unnest(kinds) AS x));
  EXECUTE format(
    'ALTER TABLE analytics.event ADD CONSTRAINT event_subject_type_check CHECK (subject_type IN (%s))',
    (SELECT pg_catalog.string_agg(pg_catalog.quote_literal(x), ', ') FROM unnest(subjects) AS x));
END
$$;
