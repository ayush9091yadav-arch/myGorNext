/**
 * Local development only: the three synthetic partner firms used by dev-seed, the account
 * fixtures and the dev account sync. Nothing here is real data (names and GSTINs are made up).
 * C-DEV-0001 and C-DEV-0002 share the group key `dev`, so one person can hold both (a two-firm
 * person); C-DEV-0003 is a group of its own.
 */
import type pg from 'pg';

export interface DevFirm {
  cardCode: string;
  name: string;
  groupKey: string;
  gstin: string;
}

export const DEV_FIRMS: readonly DevFirm[] = [
  { cardCode: 'C-DEV-0001', name: 'Sample Electronics', groupKey: 'dev', gstin: '24AAAAA0001A1Z5' },
  { cardCode: 'C-DEV-0002', name: 'Sample Appliances', groupKey: 'dev', gstin: '24AAAAA0002A1Z5' },
  { cardCode: 'C-DEV-0003', name: 'Sample Digital', groupKey: 'dev3', gstin: '24AAAAA0003A1Z5' },
];

/** Creates the dev firms (or re-activates them); returns their ids by card code. */
export async function ensureDevFirms(db: pg.Client | pg.Pool): Promise<Map<string, string>> {
  const ids = new Map<string, string>();
  for (const f of DEV_FIRMS) {
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO core.firm (card_code, name, group_key, active)
       VALUES ($1, $2, $3, true)
       ON CONFLICT (card_code) DO UPDATE SET active = true
       RETURNING id`,
      [f.cardCode, f.name, f.groupKey],
    );
    ids.set(f.cardCode, rows[0]!.id);
  }
  return ids;
}
