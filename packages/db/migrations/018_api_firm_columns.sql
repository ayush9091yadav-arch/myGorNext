-- 018: the account summary shows the partner's own CardCode. portal_api gets SELECT on exactly
-- core.firm (id, card_code, name), never the other columns and never a write. The API reads it
-- only for the session's firm (WHERE id = the session firm, inside DealerDb.run); core.firm
-- holds no account data. 001-017 are immutable.
GRANT USAGE ON SCHEMA core TO portal_api;
GRANT SELECT (id, card_code, name) ON core.firm TO portal_api;
