-- Plan 6 (decision 105): the source reference of each catalogue photo, so the sync re-encodes a
-- photo only when its source reference or its source bytes changed (photo.sha256 is the sha-256
-- of the source bytes). NULL = unknown source: the next run re-encodes it. 019 is left as it is
-- (development databases have applied it). Numbering: plan 4's paused branch also has a 020;
-- whichever branch merges second renumbers its files and notes it here.
ALTER TABLE catalogue.photo ADD COLUMN source_ref text CHECK (length(source_ref) <= 2000);
