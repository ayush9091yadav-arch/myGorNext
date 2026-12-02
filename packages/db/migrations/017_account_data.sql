-- Plan 3 account data. 001-016 are immutable; additive only.
-- Per-partner account tables filled by the sync worker (portal_sync, BYPASSRLS) and read by the
-- API (portal_api) through FORCED row-level security keyed on app.dealer_id, as in 001.
-- 001's "GRANT ... ON ALL TABLES" covered only the tables that existed then, so every table here
-- is granted explicitly. Partners never see stock or a credit limit: no such column exists.
-- Document codes are the standard set IN, CN, GR, RCT, JE, PS, DT.
-- dealer.document.sap_type / doc_entry are internal SAP keys: the API must never select them.

-- One row per synced firm; synced_at = last successful sync run (the as-of time).
CREATE TABLE dealer.account (
  firm_id      uuid PRIMARY KEY REFERENCES core.firm (id),
  card_name    text NOT NULL,
  gstin        text,
  window_start date NOT NULL,
  opening      numeric(14, 2) NOT NULL,
  sap_balance  numeric(14, 2) NOT NULL,
  synced_at    timestamptz NOT NULL
);

-- Ledger statement lines; replaced by delete + insert on every sync.
CREATE TABLE dealer.ledger_line (
  id        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  firm_id   uuid NOT NULL REFERENCES core.firm (id),
  seq       int  NOT NULL,
  posted_on date NOT NULL,
  code      text CHECK (code IN ('IN', 'CN', 'GR', 'RCT', 'JE', 'PS', 'DT')),
  number    text NOT NULL,
  narration text NOT NULL,
  debit     numeric(14, 2) NOT NULL,
  credit    numeric(14, 2) NOT NULL,
  balance   numeric(14, 2) NOT NULL,
  cancelled boolean NOT NULL,
  UNIQUE (firm_id, seq)
);
CREATE INDEX ledger_line_firm_posted_idx ON dealer.ledger_line (firm_id, posted_on, seq);

-- Outstanding: open documents and cheques in hand; replaced by delete + insert on every sync.
CREATE TABLE dealer.open_item (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  firm_id       uuid NOT NULL REFERENCES core.firm (id),
  kind          text NOT NULL CHECK (kind IN ('document', 'cheque')),
  code          text CHECK (code IN ('IN', 'CN', 'GR', 'RCT', 'JE', 'PS', 'DT')),
  number        text NOT NULL,
  posted_on     date NOT NULL,
  due_on        date,
  amount        numeric(14, 2) NOT NULL,
  open          numeric(14, 2) NOT NULL,
  cheque_number text,
  cheque_bank   text,
  cheque_date   date,
  seq           int NOT NULL
);

-- Invoices and credit notes; upserted on (firm_id, sap_type, doc_entry) so a document keeps
-- its UUID (and its PDF) across sync runs.
CREATE TABLE dealer.document (
  id        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  firm_id   uuid NOT NULL REFERENCES core.firm (id),
  code      text NOT NULL CHECK (code IN ('IN', 'CN', 'GR')),
  sap_type  smallint NOT NULL CHECK (sap_type IN (13, 14)),
  doc_entry int  NOT NULL,
  number    text NOT NULL,
  doc_date  date NOT NULL,
  due_on    date,
  total     numeric(14, 2) NOT NULL,
  cancelled boolean NOT NULL,
  UNIQUE (firm_id, sap_type, doc_entry),
  UNIQUE (id, firm_id)  -- target of document_pdf's composite FK
);
CREATE INDEX document_firm_date_idx ON dealer.document (firm_id, doc_date DESC);

-- The composite FK binds a PDF to its document's own firm: firm_id cannot differ from the
-- document's, so RLS on document_pdf scopes exactly as RLS on document.
CREATE TABLE dealer.document_pdf (
  document_id  uuid PRIMARY KEY,
  firm_id      uuid NOT NULL REFERENCES core.firm (id),
  bytes        bytea NOT NULL,
  sha256       text NOT NULL,
  source_key   text NOT NULL,
  published_at timestamptz NOT NULL,
  FOREIGN KEY (document_id, firm_id) REFERENCES dealer.document (id, firm_id) ON DELETE CASCADE
);

-- ---------------------------------------------------------------- row-level security
ALTER TABLE dealer.account ENABLE ROW LEVEL SECURITY;
ALTER TABLE dealer.account FORCE ROW LEVEL SECURITY;
CREATE POLICY dealer_scope ON dealer.account
  USING (firm_id = nullif(pg_catalog.current_setting('app.dealer_id', true), '')::uuid);

ALTER TABLE dealer.ledger_line ENABLE ROW LEVEL SECURITY;
ALTER TABLE dealer.ledger_line FORCE ROW LEVEL SECURITY;
CREATE POLICY dealer_scope ON dealer.ledger_line
  USING (firm_id = nullif(pg_catalog.current_setting('app.dealer_id', true), '')::uuid);

ALTER TABLE dealer.open_item ENABLE ROW LEVEL SECURITY;
ALTER TABLE dealer.open_item FORCE ROW LEVEL SECURITY;
CREATE POLICY dealer_scope ON dealer.open_item
  USING (firm_id = nullif(pg_catalog.current_setting('app.dealer_id', true), '')::uuid);

ALTER TABLE dealer.document ENABLE ROW LEVEL SECURITY;
ALTER TABLE dealer.document FORCE ROW LEVEL SECURITY;
CREATE POLICY dealer_scope ON dealer.document
  USING (firm_id = nullif(pg_catalog.current_setting('app.dealer_id', true), '')::uuid);

ALTER TABLE dealer.document_pdf ENABLE ROW LEVEL SECURITY;
ALTER TABLE dealer.document_pdf FORCE ROW LEVEL SECURITY;
CREATE POLICY dealer_scope ON dealer.document_pdf
  USING (firm_id = nullif(pg_catalog.current_setting('app.dealer_id', true), '')::uuid);

-- ---------------------------------------------------------------- grants
GRANT SELECT ON dealer.account, dealer.ledger_line, dealer.open_item, dealer.document,
  dealer.document_pdf TO portal_api;
GRANT SELECT, INSERT, UPDATE, DELETE ON dealer.account, dealer.ledger_line, dealer.open_item,
  dealer.document, dealer.document_pdf TO portal_sync;
