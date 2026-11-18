-- Partner portal, review Task 9 I1: each alert and outbox message is tracked per recipient and
-- per channel, so a recipient that already got it is never sent it again, and an email is still
-- tried while WhatsApp is down. 001-007 are immutable; this is additive. The state sits on the
-- rows themselves, so the 30-day purge removes it with them.
--
-- audit.alert.delivery: {"<channel>:<recipient hash>": {"attempts": n, "at": iso|null,
--   "error": text}}. Recipients (ALERT_MOBILES, ALERT_EMAILS) are stored as hashes only.
-- audit.alert.sent_at stays "first delivered on any channel"; done_at is set once every
--   recipient has it or has used its tries, and ends the work on that alert.
-- auth.message_outbox.delivered: {"<channel>:<person id>": iso} for each delivered copy.

ALTER TABLE audit.alert
  ADD COLUMN delivery jsonb NOT NULL DEFAULT '{}',
  ADD COLUMN done_at  timestamptz;
UPDATE audit.alert SET done_at = sent_at WHERE sent_at IS NOT NULL;
CREATE INDEX alert_pending ON audit.alert (at) WHERE done_at IS NULL;

ALTER TABLE auth.message_outbox ADD COLUMN delivered jsonb NOT NULL DEFAULT '{}';
