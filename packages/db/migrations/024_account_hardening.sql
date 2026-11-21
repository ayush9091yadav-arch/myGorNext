-- Plan 4: incremental sync state, delivery state, LR facts and the Outstanding-to-ledger tie.
-- 001-023 are immutable; additive only. Every new table is granted explicitly (001's
-- "GRANT ... ON ALL TABLES" covered only the tables that existed then).

-- Ruling 95: the change-probe fingerprint per firm. Internal to the sync worker: no grant to
-- portal_api or portal_auth (portal_auth has USAGE on core, so it must get no table grant here).
CREATE TABLE core.account_sync_state (
  firm_id     uuid PRIMARY KEY REFERENCES core.firm (id),
  fingerprint text NOT NULL,
  probed_at   timestamptz NOT NULL,
  full_at     timestamptz NOT NULL
);
GRANT SELECT, INSERT, UPDATE, DELETE ON core.account_sync_state TO portal_sync;

-- Ruling 99: the ledger balance up to IST today and whether Outstanding ties to it. Nullable:
-- rows written by plan 3 carry no value until the next sync run.
ALTER TABLE dealer.account
  ADD COLUMN ledger_today numeric(14, 2),
  ADD COLUMN os_ties      boolean;

-- Ruling 93: dispatch facts from the invoice. OINV.U_LrNo is typed text, so only a plain
-- reference is stored (Ruling 76: no free text to partners).
ALTER TABLE dealer.document
  ADD COLUMN lr_number text CHECK (lr_number ~ '^[A-Za-z0-9/-]{1,30}$'),
  ADD COLUMN lr_date   date;

-- Ruling 94: delivery states reported by Sales Connect, only past facts. "Invoiced" and
-- "Dispatched" are worked out from the document itself, so only these two states are stored.
-- The composite FK binds a state to its document's own firm (as document_pdf in 017), so RLS
-- here scopes exactly as RLS on document; the state goes when its document goes.
CREATE TABLE dealer.delivery_state (
  document_id uuid PRIMARY KEY,
  firm_id     uuid NOT NULL REFERENCES core.firm (id),
  state       text NOT NULL CHECK (state IN ('out_for_delivery', 'delivered')),
  state_on    date,
  synced_at   timestamptz NOT NULL,
  FOREIGN KEY (document_id, firm_id) REFERENCES dealer.document (id, firm_id) ON DELETE CASCADE,
  CHECK (state <> 'delivered' OR state_on IS NOT NULL)
);

ALTER TABLE dealer.delivery_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE dealer.delivery_state FORCE ROW LEVEL SECURITY;
CREATE POLICY dealer_scope ON dealer.delivery_state
  USING (firm_id = nullif(pg_catalog.current_setting('app.dealer_id', true), '')::uuid);

GRANT SELECT ON dealer.delivery_state TO portal_api;
GRANT SELECT, INSERT, UPDATE, DELETE ON dealer.delivery_state TO portal_sync;

-- Ruling 99: severity 3 is an informational alert (`os_ledger_gap`, the Outstanding-to-ledger
-- gap); 002 allowed only 1 and 2.
ALTER TABLE audit.alert DROP CONSTRAINT alert_severity_check;
ALTER TABLE audit.alert ADD CONSTRAINT alert_severity_check CHECK (severity IN (1, 2, 3));
