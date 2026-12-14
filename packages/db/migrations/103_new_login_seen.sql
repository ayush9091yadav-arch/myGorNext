-- 103: owner 11-12-2026 (Ruling 555): the "New login on ..." notice is shown once, for about 8
-- seconds, then marked seen so it does not come back on the next open or on the web. The device
-- stays listed under You > Devices; nothing is deleted. Additive and nullable.
ALTER TABLE auth.trusted_device ADD COLUMN IF NOT EXISTS banner_seen_at timestamptz;
GRANT UPDATE (banner_seen_at) ON auth.trusted_device TO portal_auth;
