-- 080: GroNext's own notification settings (Sales Connect "myGroNext Settings", pulled by the
-- settings feed) and broadcasts ("Send notification" in Sales Connect, pulled by the broadcasts
-- feed); docs/notify-settings-contract.md. 001-079 are untouched; additive only. No alert group
-- is added (dealer.notify_pref is unchanged): installed 1.0.1 apps list the groups strictly.
--
-- catalogue.notify_settings (in catalogue: the API role has no access to schema core): ONE row,
-- the last good copy of the settings feed. `types` is a jsonb object kind -> {push, in_app,
-- show_amounts}; a kind with no entry (or no row at all) is push on, in-app on, amounts off.
-- quiet_from / quiet_to are minutes after midnight IST (both null: none). The worker writes it;
-- the API only reads it (the in-app list hides a kind whose in_app is off).
CREATE TABLE catalogue.notify_settings (
  id                    boolean PRIMARY KEY DEFAULT true CHECK (id),
  synced_at             timestamptz NOT NULL,
  types                 jsonb NOT NULL DEFAULT '{}',
  quiet_from            smallint CHECK (quiet_from BETWEEN 0 AND 1439),
  quiet_to              smallint CHECK (quiet_to BETWEEN 0 AND 1439),
  broadcast_daily_cap   smallint NOT NULL DEFAULT 2 CHECK (broadcast_daily_cap BETWEEN 1 AND 20),
  CHECK ((quiet_from IS NULL) = (quiet_to IS NULL))
);
GRANT SELECT ON catalogue.notify_settings TO portal_api;
GRANT SELECT, INSERT, UPDATE, DELETE ON catalogue.notify_settings TO portal_sync;

-- A broadcast notice (stored kind `broadcast`; the API serves it as a `letter` notice, which
-- 1.0.1 apps know): a short title (name) and text (body) from GroNext, and where a tap opens
-- (home, a product by item code, a brand by code, a scheme, a letter, in ref). broadcast_type is
-- the settings row that governs it (`ann:` announcements and `let:` letters come through the same
-- feed). One notice per (firm, broadcast id) through event_key `broadcast:<id>`.
ALTER TABLE dealer.notification
  ADD COLUMN body text CHECK (length(body) BETWEEN 1 AND 180),
  ADD COLUMN opens text CHECK (opens IN ('home', 'product', 'brand', 'scheme', 'letter')),
  ADD COLUMN broadcast_type text CHECK (broadcast_type IN ('broadcast', 'announcement', 'letter'));
-- The kind lists keep 060's `issue`.
ALTER TABLE dealer.notification DROP CONSTRAINT notification_kind_check;
ALTER TABLE dealer.notification DROP CONSTRAINT notification_ref_kind_check;
ALTER TABLE dealer.notification DROP CONSTRAINT notification_fields_check;
ALTER TABLE dealer.notification
  ADD CONSTRAINT notification_kind_check
    CHECK (kind IN ('invoice', 'credit_note', 'receipt', 'offer', 'launch', 'dispatched',
                    'delivered', 'order', 'letter', 'issue', 'broadcast')),
  ADD CONSTRAINT notification_ref_kind_check
    CHECK (kind = 'broadcast' OR (kind IN ('offer', 'launch', 'letter')) = (ref IS NOT NULL)),
  ADD CONSTRAINT notification_fields_check
    CHECK ((kind = 'order') = (order_id IS NOT NULL AND order_state IS NOT NULL
                                AND issue_id IS NULL)
           AND (kind = 'issue') = (order_id IS NOT NULL AND issue_id IS NOT NULL
                                   AND issue_event IS NOT NULL AND order_state IS NULL)
           AND (kind = 'broadcast') = (opens IS NOT NULL AND body IS NOT NULL
                                       AND broadcast_type IS NOT NULL AND name IS NOT NULL)
           AND (opens IS NULL OR (opens = 'home') = (ref IS NULL))
           AND (kind = 'broadcast' OR (opens IS NULL AND body IS NULL AND broadcast_type IS NULL))
           AND (kind IN ('offer', 'launch', 'order', 'letter', 'issue', 'broadcast')
                OR (doc_code IS NOT NULL AND doc_number IS NOT NULL AND doc_date IS NOT NULL)));
GRANT SELECT (body, opens, broadcast_type) ON dealer.notification TO portal_api;
