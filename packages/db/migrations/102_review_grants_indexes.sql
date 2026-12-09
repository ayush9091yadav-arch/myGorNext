-- 102: deep review 09-12-2026 (API and database) L1/L2 indexes, L3 narrower UPDATE grants, L4
-- audit rows the API cannot forge as freely.
--
-- Indexes. Plain CREATE INDEX (the runner applies each file in one transaction, so not
-- CONCURRENTLY). Live sizes read on 09-12-2026: audit.event 689 rows (280 kB),
-- dealer.document_line 756 rows (416 kB): each build takes milliseconds.

-- L1: a person's activity for staff (auth.person_audit_events: actor, newest first).
CREATE INDEX IF NOT EXISTS event_actor_at_idx ON audit.event (actor_person_id, at DESC, id DESC);

-- L2: "last GST % bought" (catalogue product page, per item) and "units last bought" (Home) look
-- for a store's invoice lines of ONE item; only (firm_id, document_id) existed.
CREATE INDEX IF NOT EXISTS document_line_firm_item_idx ON dealer.document_line (firm_id, item_code);

-- L3: portal_api may UPDATE only the columns the API writes (a key column, a store or a person
-- can no longer be rewritten by any statement). wish_item is never updated.
REVOKE UPDATE ON dealer.cart, dealer.cart_line, dealer.saved_line, dealer.recent_view,
  dealer.search_history, dealer.wish_item FROM portal_api;
GRANT UPDATE (version, updated_at) ON dealer.cart TO portal_api;
GRANT UPDATE (units) ON dealer.cart_line TO portal_api;
GRANT UPDATE (units, item_name, brand, saved_at) ON dealer.saved_line TO portal_api;
GRANT UPDATE (viewed_at) ON dealer.recent_view TO portal_api;
GRANT UPDATE (searched_at) ON dealer.search_history TO portal_api;

-- L4 (1): audit rows. The API and the login role write only what their code writes; `id` and the
-- time `at` always come from the database (no back-dated or pre-numbered row), and an alert can
-- never be written as already sent (`sent_at`). The database cannot know which session made a
-- request, so who the row names stays the API's word (docs/security.md).
REVOKE INSERT ON audit.event FROM portal_api, portal_auth;
GRANT INSERT (actor_person_id, firm_id, action, detail, request_id) ON audit.event
  TO portal_api, portal_auth;
REVOKE INSERT ON audit.alert FROM portal_api, portal_auth;
GRANT INSERT (severity, code, detail) ON audit.alert TO portal_api, portal_auth;

-- L4 (2): usage events are NOT bound here. They are written in batches across stores, and a
-- check that refused one row would lose the whole batch; the API stays the judge of who a usage
-- row names (docs/security.md, residual risk).
