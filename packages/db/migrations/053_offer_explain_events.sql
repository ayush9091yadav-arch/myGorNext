-- 053: "Explain to customer" usage events (Ruling 416, owner 23-11-2026). 001-044 are untouched;
-- 045-052 are other branches'.
--
-- Two more client kinds, offer_explain_view and offer_explain_share (subject: the offer, which
-- the table already allows). No new column and no props: the dealer's typed price is never sent.
--
-- ADDITIVE on purpose: several branches redefine analytics.event's kind check with their own
-- list, so this one reads the kinds the check allows now and adds its two, keeping whatever an
-- earlier migration (of any branch) added.
DO $$
DECLARE
  c record;
  kinds text[] := ARRAY['offer_explain_view', 'offer_explain_share'];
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
  -- An IN list of quoted literals, so the next additive migration can read it the same way.
  EXECUTE format('ALTER TABLE analytics.event ADD CONSTRAINT event_kind_check CHECK (kind IN (%s))',
    (SELECT pg_catalog.string_agg(pg_catalog.quote_literal(x), ', ') FROM unnest(kinds) AS x));
END
$$;
