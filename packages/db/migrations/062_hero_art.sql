-- myGroNext: the Home slider's art set (Ruling 433, review points 69 to 75; Fable's CHOICE.md).
-- Additive.
--
-- One row for each catalogue item that may stand in the Home slider: the maker's official
-- render ('render', an exact model or a marked family render) or our own catalogue photo that
-- someone looked at and passed ('catalogue'). The set IS the approved list: an item with no row,
-- or with approved = false, never appears in the slider. Every picture has a clear background
-- (a catalogue photo is cut from its white once, when it is loaded) and is kept as WebP with
-- alpha in three widths, so the web and the app draw one kind of image.
--
-- The loader (apps/sync-worker/scripts/hero-art-load.ts, as portal_sync) writes the rows; the API
-- (portal_api) reads them for the hero and serves the bytes (GET /v1/catalogue/hero-art/:code),
-- cached by sha256. Rows are switched off (approved = false), never deleted (history).

CREATE TABLE content.hero_art (
  item_code   text PRIMARY KEY CHECK (item_code ~ '^[A-Za-z0-9._-]{1,40}$'),
  kind        text NOT NULL CHECK (kind IN ('render', 'catalogue')),
  match       text NOT NULL CHECK (match IN ('exact', 'family')),
  source_url  text CHECK (source_url IS NULL OR (source_url LIKE 'https://%' AND length(source_url) <= 2048)),
  note        text CHECK (note IS NULL OR length(note) <= 500),
  -- the day someone looked at the picture and passed it
  looked_on   date NOT NULL,
  approved    boolean NOT NULL DEFAULT true,
  -- the trimmed cut-out's own size (its shape decides tall or wide)
  width       int NOT NULL CHECK (width BETWEEN 16 AND 8000),
  height      int NOT NULL CHECK (height BETWEEN 16 AND 8000),
  -- sha-256 (hex) of the three encoded files: the picture's version in its address and ETag
  sha256      text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  webp_320    bytea NOT NULL CHECK (octet_length(webp_320) BETWEEN 1 AND 1048576),
  webp_640    bytea NOT NULL CHECK (octet_length(webp_640) BETWEEN 1 AND 2097152),
  webp_1040   bytea NOT NULL CHECK (octet_length(webp_1040) BETWEEN 1 AND 4194304),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  -- a catalogue cut-out must be our own photo; a render must name the maker's page
  CHECK (kind = 'catalogue' OR source_url IS NOT NULL),
  CHECK (kind = 'render' OR match = 'exact')
);

GRANT SELECT ON content.hero_art TO portal_api;
GRANT SELECT, INSERT, UPDATE ON content.hero_art TO portal_sync;
