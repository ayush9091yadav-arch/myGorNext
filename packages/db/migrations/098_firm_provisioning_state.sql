-- 098: "Block store for everyone" / "Unblock store" pushed from Sales Connect (block-gaps, 08-12-2026).
-- Written as 095 on feat/block-gaps; renumbered 098 when merged into release/next after 094-097.
-- One row per store (CardCode) that Sales Connect has blocked or unblocked:
--   seq                  the last applied store event seq (older ones are `stale`, like person_seq).
--   blocked              the store is switched off BY PROVISIONING. Only such a store may be switched on by a
--                        provisioning unblock; a store switched off by the portal admin CLI (firm:deactivate)
--                        stays off whatever Sales Connect sends.
--   unblock_apply_after  a pending unblock (held 24 h); the held_changes job applies it. A block clears it.
-- Not a per-store data table (no firm data, an admin/provisioning table like provisioning.person_seq), so no RLS.
CREATE TABLE provisioning.firm_state (
  card_code           text PRIMARY KEY,
  seq                 bigint NOT NULL CHECK (seq > 0),
  blocked             boolean NOT NULL,
  blocked_at          timestamptz,
  blocked_by          text,
  reason              text,
  unblock_apply_after timestamptz,
  unblock_requested_by text
);
CREATE INDEX firm_state_unblock_due ON provisioning.firm_state (unblock_apply_after)
  WHERE unblock_apply_after IS NOT NULL;
GRANT SELECT, INSERT, UPDATE ON provisioning.firm_state TO portal_sync;
