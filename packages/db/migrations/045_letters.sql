-- 045: letters (owner 23-11-2026, Ruling 401, docs/letters-contract.md). 001-043 are untouched.
--
-- GroNext scheme letters and the brands' letters, from Sales Connect's letters feed (SC-8). The
-- letter and its files are content (catalogue schema, as offers); who may see one is per firm
-- (dealer schema, canonical firm-key RLS): `audience_all` (every firm, now and later) or one
-- dealer.letter_firm row per firm. catalogue.letter and catalogue.letter_file carry RLS too,
-- keyed on app.dealer_id through letter_firm: another firm's letter is invisible to the
-- database itself, not only to the API's queries. Read marks are per firm (canonical RLS); the
-- API marks a letter read only after reading it through that RLS.
--
--   portal_api   SELECT on the letter tables (RLS), INSERT its own read marks.
--   portal_sync  (BYPASSRLS) writes the letters, their audience and files; reads everything.

CREATE TABLE catalogue.letter (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code          text NOT NULL UNIQUE CHECK (code ~ '^[A-Za-z0-9._-]{1,64}$'),
  kind          text NOT NULL CHECK (kind IN ('gronext_scheme', 'brand_scheme', 'price_change',
                                              'launch', 'policy', 'other')),
  brand_code    text CHECK (length(brand_code) BETWEEN 1 AND 64),
  category      text CHECK (category IN ('IT', 'CE', 'SDA')),
  title         text NOT NULL CHECK (length(title) BETWEEN 1 AND 140),
  note          text CHECK (length(note) BETWEEN 1 AND 1000),
  letter_date   date NOT NULL,
  valid_from    date,
  valid_till    date,
  published_at  timestamptz NOT NULL,
  audience_all  boolean NOT NULL,
  -- Every file of the letter is fetched and checked: until then the letter is not shown.
  ready         boolean NOT NULL DEFAULT false,
  first_seen_at timestamptz NOT NULL DEFAULT now(),
  CHECK (valid_from IS NULL OR valid_till IS NULL OR valid_from <= valid_till)
);

CREATE TABLE dealer.letter_firm (
  letter_id uuid NOT NULL REFERENCES catalogue.letter (id) ON DELETE CASCADE,
  firm_id   uuid NOT NULL REFERENCES core.firm (id) ON DELETE CASCADE,
  PRIMARY KEY (letter_id, firm_id)
);
CREATE INDEX letter_firm_firm_idx ON dealer.letter_firm (firm_id);

CREATE TABLE catalogue.letter_file (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  letter_id  uuid NOT NULL REFERENCES catalogue.letter (id) ON DELETE CASCADE,
  ord        smallint NOT NULL CHECK (ord BETWEEN 0 AND 4),
  sha256     text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  name       text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  type       text NOT NULL CHECK (type IN ('pdf', 'jpeg', 'png')),
  bytes      int NOT NULL CHECK (bytes BETWEEN 1 AND 20971520),
  -- Null until the worker has fetched and checked it.
  content    bytea CHECK (content IS NULL OR octet_length(content) = bytes),
  fetched_at timestamptz,
  UNIQUE (letter_id, sha256)
);

-- Read state per person (the unread dot); a letter is read once its page is opened.
CREATE TABLE dealer.letter_read (
  letter_id uuid NOT NULL REFERENCES catalogue.letter (id) ON DELETE CASCADE,
  firm_id   uuid NOT NULL REFERENCES core.firm (id) ON DELETE CASCADE,
  person_id uuid NOT NULL REFERENCES auth.person (id) ON DELETE CASCADE,
  read_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (letter_id, person_id, firm_id)
);

CREATE TABLE catalogue.letter_sync_state (
  id        boolean PRIMARY KEY DEFAULT true CHECK (id),
  synced_at timestamptz NOT NULL,
  letters   int NOT NULL,
  -- The first good run is a silent baseline: letters already published are not announced.
  notices_from timestamptz NOT NULL
);

-- ---------------------------------------------------------------- row-level security
-- A letter: one of the session firm's (its own row in letter_firm) or for every firm; never
-- without a firm key. letter_firm's own policy limits the EXISTS to the session firm's rows.
ALTER TABLE catalogue.letter ENABLE ROW LEVEL SECURITY;
ALTER TABLE catalogue.letter FORCE ROW LEVEL SECURITY;
CREATE POLICY letter_audience ON catalogue.letter
  USING (nullif(pg_catalog.current_setting('app.dealer_id', true), '') IS NOT NULL
         AND (audience_all OR EXISTS (
               SELECT 1 FROM dealer.letter_firm f
                WHERE f.letter_id = letter.id
                  AND f.firm_id = nullif(pg_catalog.current_setting('app.dealer_id', true), '')::uuid)));

ALTER TABLE dealer.letter_firm ENABLE ROW LEVEL SECURITY;
ALTER TABLE dealer.letter_firm FORCE ROW LEVEL SECURITY;
CREATE POLICY dealer_scope ON dealer.letter_firm
  USING (firm_id = nullif(pg_catalog.current_setting('app.dealer_id', true), '')::uuid);

-- A file: of a letter the session may see (the letter's own policy applies inside the EXISTS).
ALTER TABLE catalogue.letter_file ENABLE ROW LEVEL SECURITY;
ALTER TABLE catalogue.letter_file FORCE ROW LEVEL SECURITY;
CREATE POLICY letter_audience ON catalogue.letter_file
  USING (EXISTS (SELECT 1 FROM catalogue.letter l WHERE l.id = letter_file.letter_id));

ALTER TABLE dealer.letter_read ENABLE ROW LEVEL SECURITY;
ALTER TABLE dealer.letter_read FORCE ROW LEVEL SECURITY;
CREATE POLICY dealer_scope ON dealer.letter_read
  USING (firm_id = nullif(pg_catalog.current_setting('app.dealer_id', true), '')::uuid);

-- ---------------------------------------------------------------- grants
GRANT SELECT ON catalogue.letter, dealer.letter_firm, catalogue.letter_file TO portal_api;
GRANT SELECT, INSERT (letter_id, firm_id, person_id) ON dealer.letter_read TO portal_api;
-- The as-of time only (the same for every firm).
GRANT SELECT (id, synced_at) ON catalogue.letter_sync_state TO portal_api;
GRANT SELECT, INSERT, UPDATE, DELETE ON catalogue.letter, dealer.letter_firm, catalogue.letter_file,
  catalogue.letter_sync_state TO portal_sync;
GRANT SELECT, DELETE ON dealer.letter_read TO portal_sync;

-- ---------------------------------------------------------------- notices and usage events
-- One more in-app notice kind, `letter` (ref = the letter code), and two usage event kinds.
ALTER TABLE dealer.notification DROP CONSTRAINT notification_kind_check;
ALTER TABLE dealer.notification ADD CONSTRAINT notification_kind_check
  CHECK (kind IN ('invoice', 'credit_note', 'receipt', 'offer', 'launch', 'dispatched',
                  'delivered', 'order', 'letter'));
ALTER TABLE dealer.notification DROP CONSTRAINT notification_ref_kind_check;
ALTER TABLE dealer.notification ADD CONSTRAINT notification_ref_kind_check
  CHECK ((kind IN ('offer', 'launch', 'letter')) = (ref IS NOT NULL));
ALTER TABLE dealer.notification DROP CONSTRAINT notification_fields_check;
ALTER TABLE dealer.notification ADD CONSTRAINT notification_fields_check
  CHECK ((kind = 'order') = (order_id IS NOT NULL AND order_state IS NOT NULL)
         AND (kind IN ('offer', 'launch', 'order', 'letter')
              OR (doc_code IS NOT NULL AND doc_number IS NOT NULL AND doc_date IS NOT NULL)));

-- Additive (as 053): read the kinds and subject types the checks allow now and add the letter
-- ones, so a database that already has a later migration (another branch's kinds) keeps them.
DO $$
DECLARE
  c record;
  kinds text[] := ARRAY['letter_view', 'letter_download'];
  subjects text[] := ARRAY['letter'];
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
              AND pg_catalog.pg_get_constraintdef(oid) LIKE '%''notification''%' LOOP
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
