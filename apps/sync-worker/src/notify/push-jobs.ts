import { PUSH_DEVICE_IDLE_DAYS } from '@mygronext/shared';
import type pg from 'pg';
import type { PushConfig } from './push-config.js';

/**
 * Plan 15 jobs (Rulings 312, 314). There is no receipt job: FCM and APNs name a dead token in the
 * answer to the send (Ruling 330).
 */

export type HeartbeatMode = 'off' | 'fake' | 'live';

/** The heartbeat modes of the configured senders: direct and vapid are `live`. */
export function pushModes(p: PushConfig): {
  app: HeartbeatMode;
  web: HeartbeatMode;
  publicKey: string | null;
} {
  return {
    app: p.app.mode === 'direct' ? 'live' : p.app.mode,
    web: p.web.mode === 'vapid' ? 'live' : p.web.mode,
    publicKey: p.web.mode === 'vapid' ? p.web.publicKey : null,
  };
}

/**
 * Ruling 314: every minute, the worker tells the API whether each sender is on. The public key is
 * written only on the web row, and only while the web mode is live.
 */
export async function writePushHeartbeat(
  pool: pg.Pool,
  now: Date,
  app: HeartbeatMode,
  web: HeartbeatMode,
  vapidPublicKey: string | null,
): Promise<void> {
  await pool.query(
    `INSERT INTO core.push_channel (channel, mode, public_key, seen_at)
     VALUES ('app', $1, NULL, $4), ('web', $2, $3, $4)
     ON CONFLICT (channel) DO UPDATE
       SET mode = EXCLUDED.mode, public_key = EXCLUDED.public_key, seen_at = EXCLUDED.seen_at`,
    [app, web, web === 'live' ? vapidPublicKey : null, now],
  );
}

/** Ruling 312: a subscription whose device was not used for 90 days goes (daily). */
export async function purgePush(pool: pg.Pool, now: Date): Promise<{ subscriptions: number }> {
  const r = await pool.query(
    `DELETE FROM auth.push_subscription s
      USING auth.trusted_device d
      WHERE d.id = s.device_id
        AND d.last_used_at < $1::timestamptz - make_interval(days => $2)`,
    [now, PUSH_DEVICE_IDLE_DAYS],
  );
  return { subscriptions: r.rowCount ?? 0 };
}
