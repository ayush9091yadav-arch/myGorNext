-- myGroNext: each catalogue photo's quality and its trimmed card picture (Ruling 433 Part B,
-- review points 77 to 79). Additive.
--
-- white_edge: the share of the photo's edge that is white (the same 40-step sample as the
-- review's scan: a pixel whose every channel is 240 or more). NULL until the worker has measured
-- the photo (new photos at intake; older ones by apps/sync-worker/scripts/photo-measure.ts).
-- good: a photo with 800 px or more on its shorter side and a white edge of 0.98 or more (point
-- 75's test). Only a good photo is picked for the cards over the Home slider, the category tiles
-- and "Keep shopping for" (point 79); a weak one still shows on its own product's card and page.
-- An unmeasured photo is not good.
-- trim_thumb_webp: the card picture (400 px at most) trimmed to the product's own edges, made
-- once when the photo is measured, for a white-edged photo only (point 78). NULL: the card uses
-- the photo as it is. Same photo id, so a photo's id still changes only when its source does.

ALTER TABLE catalogue.photo
  ADD COLUMN white_edge real CHECK (white_edge IS NULL OR white_edge BETWEEN 0 AND 1),
  ADD COLUMN trim_thumb_webp bytea
    CHECK (trim_thumb_webp IS NULL OR length(trim_thumb_webp) BETWEEN 12 AND 2097152),
  ADD COLUMN good boolean GENERATED ALWAYS AS
    (COALESCE(least(width, height) >= 800 AND white_edge >= 0.98, false)) STORED;

-- Grants: catalogue.photo's table grants (019) cover the new columns: portal_api reads them,
-- portal_sync writes white_edge and trim_thumb_webp (good is computed).
