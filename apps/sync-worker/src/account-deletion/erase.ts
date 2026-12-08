/**
 * Erasing a person on the portal (Ruling 504; docs/account-deletion-contract.md section 4). Runs
 * inside the caller's transaction (the status job's), so the login data, the tombstone, the
 * request's own snapshots and the audit event all go together or not at all.
 *
 * Deleted: every trusted device and push token (so every session ends: the person row is also
 * blocked and its version raised), notification settings and quiet hours, notification read
 * marks and queued messages, cart, wish list, saved lines, recent views and searches, letter
 * and announcement marks, usage events, held provisioning changes, the admin and membership
 * blocks, every membership, the sign-in history and message queue of the number, its WhatsApp
 * keyword time and any quarantined provisioning event of the person (through
 * `auth.erase_login_data`, migration 077), and the snapshots (name, last 4, firms, note) of
 * every deletion request the person ever made. A WhatsApp STOP is moved to a keyed-hash list
 * (`core.wa_stop_erased`): the opt-out keeps working, the number is no longer stored.
 *
 * Kept: the person row as a tombstone (`ext_ref` = the Partner User name, `erased_at`, a
 * placeholder mobile no login can match, the name "Former user"), so orders, order help and
 * reports the person placed keep their person id and read "Former user"; the firm's business
 * records; `provisioning.person_seq` and `provisioning.event` (no personal data), so a later
 * `user.upsert` for the same personRef is rejected `erased`.
 */
import { FORMER_USER } from '@mygronext/shared';
import type pg from 'pg';

export interface EraseResult {
  /** False when the person was already erased or no longer exists. */
  erased: boolean;
}

/** Person-keyed tables the erase empties, as (table, person column). All are BYPASSRLS for the worker. */
const BY_PERSON: readonly (readonly [string, string])[] = [
  ['auth.push_subscription', 'person_id'],
  ['auth.trusted_device', 'person_id'],
  // Migration 095: a brand login's allowed brands.
  ['auth.brand_scope', 'person_id'],
  ['core.notify_message', 'person_id'],
  ['dealer.notification_read', 'person_id'],
  ['dealer.notify_pref', 'person_id'],
  ['dealer.cart', 'person_id'],
  ['dealer.wish_item', 'person_id'],
  ['dealer.saved_line', 'person_id'],
  ['dealer.recent_view', 'person_id'],
  ['dealer.search_history', 'person_id'],
  ['dealer.letter_read', 'person_id'],
  ['dealer.announcement_dismissal', 'person_id'],
  ['dealer.scheme_seen', 'person_id'],
  ['analytics.event', 'person_id'],
  ['provisioning.admin_block', 'person_id'],
  ['provisioning.membership_block', 'person_id'],
  ['auth.membership', 'person_id'],
];

export async function erasePerson(
  c: pg.PoolClient,
  personId: string,
  personRef: string,
  scName: string,
  now: Date,
): Promise<EraseResult> {
  const p = await c.query<{ id: string; mobile: string; erased_at: Date | null }>(
    'SELECT id, mobile, erased_at FROM auth.person WHERE id = $1 AND ext_ref = $2 FOR UPDATE',
    [personId, personRef],
  );
  const row = p.rows[0];
  if (row === undefined || row.erased_at !== null) return { erased: false };
  for (const [table, col] of BY_PERSON)
    await c.query(`DELETE FROM ${table} WHERE ${col} = $1`, [personId]);
  await c.query('DELETE FROM provisioning.held_change WHERE person_ref = $1', [personRef]);
  await c.query('SELECT auth.erase_login_data($1, $2, $3)', [personId, row.mobile, personRef]);
  // Every request row of the person, not only the approved one: an earlier rejected, cancelled
  // or "not received" request still held the name, the note and the number's end (review M1).
  // A rejected row must keep a reason (table check), so GroNext's words become a fixed text.
  await c.query(
    `UPDATE auth.deletion_request
        SET name = $2, mobile_last4 = '0000', firms = '[]'::jsonb, last_owner_of = '{}',
            note = NULL,
            partner_reason = CASE WHEN status = 'rejected' THEN 'Removed' ELSE NULL END
      WHERE person_id = $1`,
    [personId, FORMER_USER],
  );
  await c.query(
    `UPDATE auth.person
        SET mobile = 'erased:' || id::text, display_name = $2, email = NULL, status = 'blocked',
            erased_at = $3, login_not_before = NULL, privacy_version = NULL,
            privacy_accepted_at = NULL, last_login_at = NULL, version = version + 1
      WHERE id = $1`,
    [personId, FORMER_USER, now],
  );
  await c.query(
    `INSERT INTO audit.event (action, detail) VALUES ('provisioning.user_erased', $1)`,
    [{ personRef, at: now.toISOString(), scName }],
  );
  return { erased: true };
}
