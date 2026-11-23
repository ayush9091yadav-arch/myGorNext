import { type PickupSettings, pickupSettingsFrom } from '@mygronext/shared';
import type { DealerTx } from '../scope/dealer-db.service.js';

/**
 * Ruling 402: the pickup settings the API books against: the last good Sales Connect pickup feed
 * the worker stored (catalogue.pickup_settings), else the shared defaults (Sunday closed only).
 */
export async function readPickupSettings(tx: DealerTx, nowMs: number): Promise<PickupSettings> {
  const r = await tx.query<{ doc: unknown; synced_at: Date }>(
    'SELECT doc, synced_at FROM catalogue.pickup_settings WHERE id = 1',
  );
  const row = r.rows[0];
  return pickupSettingsFrom(
    row === undefined ? null : { doc: row.doc, syncedAt: row.synced_at },
    nowMs,
  );
}
