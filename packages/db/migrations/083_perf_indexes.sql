-- 083: indexes found by the event-scale performance check (docs/performance.md): 5,000 stores,
-- 5 years of documents, EXPLAIN (ANALYZE, BUFFERS) on the queries the app runs. Additive only:
-- nothing is dropped except an index that the new one fully covers; 001-080 are untouched and an
-- older image runs on this schema unchanged (it only gets faster).
--
-- Every dealer.* table is read under FORCED RLS whose predicate is firm_id = app.dealer_id, so a
-- table with no index that LEADS with firm_id is read in full on every request, and in full again
-- once per store by the nightly sync's DELETE .. WHERE firm_id. These were the gaps.
--
-- Locking: CREATE INDEX takes a SHARE lock (reads continue, writes to that table wait) for the
-- time of the build; the migration runner wraps a file in one transaction, so CONCURRENTLY is not
-- available here. The builds are seconds, not minutes: measured on 5,000 stores / 4.3 million
-- documents / 15 million document lines (the table sizes of docs/performance.md) the largest
-- (document_line, 15 M rows) took 15 s on a dev PC, the others 0.2 to 12 s. Run the migration
-- when the account sync is idle (it is the only writer to these tables) and the lock is invisible
-- to partners (they only read).

-- Outstanding, the Documents status column and the nightly refresh read a store's open items by
-- firm (and, for the status, by invoice number). No index of any kind led with firm_id.
CREATE INDEX IF NOT EXISTS open_item_firm_number_idx ON dealer.open_item (firm_id, number);

-- The Documents list asks "has this document a PDF?" for every row of a page.
CREATE INDEX IF NOT EXISTS document_pdf_firm_idx ON dealer.document_pdf (firm_id);

-- Row lookups by (document, firm): the planner combined document_line_pkey and the single-column
-- firm index with a BitmapAnd that read every line of the store (45,000 index entries for a
-- busy one) once per document of a page. One composite index answers both quals directly, and
-- also serves the per-firm delete (firm_id is its leading column), so the old index goes.
CREATE INDEX IF NOT EXISTS document_line_firm_doc_idx ON dealer.document_line (firm_id, document_id);
DROP INDEX IF EXISTS dealer.document_line_firm_idx;

-- An order's invoices, a document's related credit notes and the Delivery step join the document
-- by (firm, code, number); only (firm, date) existed.
CREATE INDEX IF NOT EXISTS document_firm_code_number_idx ON dealer.document (firm_id, code, number);

-- Receipt notices ("is this receipt still in the ledger?") and related documents look a ledger
-- line up by (firm, code, number); only (firm, seq) and (firm, date, seq) existed.
CREATE INDEX IF NOT EXISTS ledger_line_firm_code_number_idx ON dealer.ledger_line (firm_id, code, number);

-- The notification fan-out, the team page and every "people of this store" lookup read
-- memberships by firm; the primary key leads with person_id.
CREATE INDEX IF NOT EXISTS membership_firm_idx ON auth.membership (firm_id);
