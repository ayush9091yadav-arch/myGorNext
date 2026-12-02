-- myGroNext: GroNext's own brand art (Ruling 423), the Home banners' way (Ruling 419, migration
-- 058). Additive.
--
-- The brand stores show each brand's official logo and art bundled with the API
-- (apps/api/brand-art). GroNext can swap in a brand's partner-kit art (or HP's product API
-- pictures) without a release: a logo, and up to 5 hero slides, per brand kit. The admin CLI
-- (brand-art:set / brand-art:clear, as portal_sync) writes them; the API reads them for the store
-- and for the logo route. The full rules (an https picture on the configured CDN origin, PNG, WebP
-- or JPEG; the pilot's word rule; a known group) live in @mygronext/shared and run on write and
-- again on read. The checks here are only the floor. Rows are disabled, never deleted (history).

CREATE TABLE content.brand_art (
  kit         text PRIMARY KEY CHECK (kit ~ '^[a-z0-9-]{1,40}$'),
  logo_url    text CHECK (logo_url IS NULL OR (logo_url LIKE 'https://%' AND length(logo_url) <= 2048)),
  -- [{ "image": "https://...", "headline": "...", "group": "<slug>" | null }], at most 5
  slides      jsonb NOT NULL DEFAULT '[]'::jsonb
              CHECK (jsonb_typeof(slides) = 'array' AND jsonb_array_length(slides) <= 5
                     AND octet_length(slides::text) <= 16384),
  active      boolean NOT NULL DEFAULT true,
  updated_at  timestamptz NOT NULL DEFAULT now()
);

GRANT SELECT ON content.brand_art TO portal_api;
GRANT SELECT, INSERT, UPDATE ON content.brand_art TO portal_sync;
