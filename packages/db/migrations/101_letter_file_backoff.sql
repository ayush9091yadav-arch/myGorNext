-- 101 Letter file backoff (worker review 09-12-2026, finding 15, Ruling 549).
-- The letters sync fetches the files it does not hold, 20 a run, newest letter first. A file the
-- source refuses (or whose bytes do not match the feed) stayed at the head of that queue for ever
-- and starved every file behind it. Now a refused file waits: `tries` counts the refusals and
-- `next_try_at` is when it may be asked for again (30 minutes, doubling, at most 24 hours). Both
-- are reset when the file is stored. Additive only: the table-level grants of 045 (portal_sync
-- reads and writes, portal_api reads) and its row-level security already cover new columns.
ALTER TABLE catalogue.letter_file
  ADD COLUMN tries int NOT NULL DEFAULT 0 CHECK (tries >= 0),
  ADD COLUMN next_try_at timestamptz;
