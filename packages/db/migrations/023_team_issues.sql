-- Plan 9 (roadmap plan 8): the team card and "Report a problem" (rulings 139-150,
-- docs/team-issues-contract.md). 001-022 are immutable; additive only.
--
-- Both tables are per firm: FORCED RLS keyed on app.dealer_id exactly as 017 (one FOR ALL policy, so
-- its USING is also the WITH CHECK on insert). Every grant is explicit.

-- What the SC-6 team feed says about one firm; replaced by the sync worker (portal_sync) on every
-- good run, deleted when a good feed no longer lists the firm (the card then shows the desks).
-- A person is a NAME only: there is no phone, mobile or e-mail column, and there must never be one
-- (ruling 139: partners call the desk lines, configured on the API).
CREATE TABLE dealer.team_contact (
  firm_id      uuid PRIMARY KEY REFERENCES core.firm (id),
  territory    text CHECK (length(territory) BETWEEN 1 AND 80),
  buys         text[] NOT NULL CHECK (buys <@ ARRAY['IT', 'CE', 'SDA']::text[]),
  sales_person text CHECK (length(sales_person) BETWEEN 1 AND 80),
  -- has_map: the territory + category owner map exists for the firm's territory.
  has_map      boolean NOT NULL,
  owner_it     text CHECK (length(owner_it) BETWEEN 1 AND 80),
  owner_ce     text CHECK (length(owner_ce) BETWEEN 1 AND 80),
  owner_sda    text CHECK (length(owner_sda) BETWEEN 1 AND 80),
  synced_at    timestamptz NOT NULL,
  CHECK (has_map OR (owner_it IS NULL AND owner_ce IS NULL AND owner_sda IS NULL))
);

-- "Report a problem" (ruling 141). Written by the API (portal_api) under RLS: firm, person, role,
-- type and text only; the times and the status are the database's defaults, so the API can neither
-- backdate a report nor mark it resolved. The row is also the outbox of the signed push to Sales
-- Connect (push_* columns, portal_sync only); the status comes back through the team feed.
CREATE TABLE dealer.partner_issue (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  firm_id      uuid NOT NULL REFERENCES core.firm (id),
  person_id    uuid NOT NULL REFERENCES auth.person (id) ON DELETE CASCADE,
  -- The reporter's role in the firm when they sent it (the push names it).
  role         text NOT NULL CHECK (role IN ('owner', 'accounts', 'purchaser', 'viewer')),
  type         text NOT NULL CHECK (type IN ('ledger_mismatch', 'document_missing', 'delivery',
                                             'login', 'privacy', 'other')),
  -- Plain text, cleaned by the API (10-1,000 characters); never rendered as HTML anywhere.
  body         text NOT NULL CHECK (length(body) BETWEEN 1 AND 2000),
  status       text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'in_progress', 'resolved')),
  created_at   timestamptz NOT NULL DEFAULT now(),
  status_at    timestamptz NOT NULL DEFAULT now(),
  -- The push (worker): pending -> sent (Sales Connect acknowledged, sc_name set) or refused (a 4xx).
  push_state   text NOT NULL DEFAULT 'pending' CHECK (push_state IN ('pending', 'sent', 'refused')),
  push_tries   int NOT NULL DEFAULT 0 CHECK (push_tries >= 0),
  next_push_at timestamptz NOT NULL DEFAULT now(),
  pushed_at    timestamptz,
  sc_name      text CHECK (length(sc_name) BETWEEN 1 AND 64),
  CHECK ((push_state = 'sent') = (sc_name IS NOT NULL AND pushed_at IS NOT NULL))
);
CREATE INDEX partner_issue_person_idx ON dealer.partner_issue (firm_id, person_id, created_at DESC);
CREATE INDEX partner_issue_open_idx ON dealer.partner_issue (firm_id) WHERE status <> 'resolved';
CREATE INDEX partner_issue_push_idx ON dealer.partner_issue (next_push_at)
  WHERE push_state = 'pending';

-- ---------------------------------------------------------------- row-level security
ALTER TABLE dealer.team_contact ENABLE ROW LEVEL SECURITY;
ALTER TABLE dealer.team_contact FORCE ROW LEVEL SECURITY;
CREATE POLICY dealer_scope ON dealer.team_contact
  USING (firm_id = nullif(pg_catalog.current_setting('app.dealer_id', true), '')::uuid);

ALTER TABLE dealer.partner_issue ENABLE ROW LEVEL SECURITY;
ALTER TABLE dealer.partner_issue FORCE ROW LEVEL SECURITY;
CREATE POLICY dealer_scope ON dealer.partner_issue
  USING (firm_id = nullif(pg_catalog.current_setting('app.dealer_id', true), '')::uuid);

-- ---------------------------------------------------------------- grants
GRANT SELECT ON dealer.team_contact TO portal_api;
GRANT SELECT, INSERT, UPDATE, DELETE ON dealer.team_contact TO portal_sync;

-- The API reads the partner-facing columns (never the push columns) and inserts five columns.
GRANT SELECT (id, firm_id, person_id, role, type, body, status, created_at, status_at),
  INSERT (firm_id, person_id, role, type, body)
  ON dealer.partner_issue TO portal_api;
-- The worker reads all, updates the status and push columns only (never the partner's text, type,
-- firm or person) and deletes for retention; it never inserts a report.
GRANT SELECT, DELETE,
  UPDATE (status, status_at, push_state, push_tries, next_push_at, pushed_at, sc_name)
  ON dealer.partner_issue TO portal_sync;
