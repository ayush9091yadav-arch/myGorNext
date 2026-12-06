-- 083: scheme photos (posters / creatives staff attach in Scheme Master; feed change 14, 06-12-2026).
-- 001-082 are untouched; additive only.
--
-- The sync worker downloads each photo through the signed fetch (as letter files), checks its SHA-256
-- and re-encodes it as WebP (a wide copy and a thumbnail, as the catalogue photos); the original bytes
-- are not kept. A row exists only once its bytes are held, so the API never lists a photo it cannot
-- serve. Who may see one: only a firm that has the scheme (its dealer.scheme_progress row, itself
-- under RLS), enforced here so the database refuses another firm's photo, not only the API's query.
--
--   portal_api   SELECT (RLS through the firm's own scheme progress).
--   portal_sync  (BYPASSRLS) writes and deletes.

CREATE TABLE catalogue.scheme_photo (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scheme_id  uuid NOT NULL REFERENCES catalogue.scheme (id) ON DELETE CASCADE,
  ord        smallint NOT NULL CHECK (ord BETWEEN 1 AND 6),
  -- Of the SOURCE bytes the feed names: an unchanged sha is never fetched again.
  sha256     text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  caption    text CHECK (length(caption) BETWEEN 1 AND 140),
  -- Of the wide WebP.
  width      int NOT NULL CHECK (width >= 1),
  height     int NOT NULL CHECK (height >= 1),
  full_webp  bytea NOT NULL,
  thumb_webp bytea NOT NULL,
  fetched_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (scheme_id, sha256)
);
CREATE INDEX scheme_photo_scheme_idx ON catalogue.scheme_photo (scheme_id, ord);

ALTER TABLE catalogue.scheme_photo ENABLE ROW LEVEL SECURITY;
ALTER TABLE catalogue.scheme_photo FORCE ROW LEVEL SECURITY;
CREATE POLICY scheme_scope ON catalogue.scheme_photo
  USING (EXISTS (SELECT 1 FROM dealer.scheme_progress p WHERE p.scheme_id = scheme_photo.scheme_id));

GRANT SELECT ON catalogue.scheme_photo TO portal_api;
GRANT SELECT, INSERT, UPDATE, DELETE ON catalogue.scheme_photo TO portal_sync;
