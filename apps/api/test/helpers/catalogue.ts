import { createHash } from 'node:crypto';
import { parseSpecs, unitSearchWords } from '@mygronext/shared';
import type pg from 'pg';

/*
 * Synthetic catalogue rows for API tests, written as portal_sync (the role the catalogue sync
 * uses). Brand, product and model names are made up. catalogue.* is global (one sync_state
 * row), so every test file that seeds it runs on its own database (useIsolatedDatabase).
 */

export interface SeedItem {
  code: string;
  name: string;
  model?: string | null;
  partNo?: string | null;
  warranty?: string | null;
  brand: string;
  group: string;
  createdOn: string;
  /** Ruling 436: stored as before the canonical unit words (a row not yet re-synced). */
  rawSearch?: boolean;
  /** Whole rupees, GST-inclusive; 0 = price on request. */
  nlc: number;
  nlcFrom?: string | null;
}

/** Lower-case letters and digits, everything else one space (as the sync's searchText). */
const searchText = (parts: (string | null | undefined)[]): string =>
  parts
    .filter((p): p is string => typeof p === 'string')
    .join(' ')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

/** A tiny stand-in "WebP" (RIFF header + marker); the API serves bytes as stored. */
export const fakeWebp = (tag: string): Buffer =>
  Buffer.concat([Buffer.from('RIFF\x10\x00\x00\x00WEBPVP8 ', 'latin1'), Buffer.from(tag)]);

export class CatalogueSeed {
  private readonly brands = new Map<string, { id: string; name: string }>();
  private readonly groups = new Map<string, { id: string; name: string; category: string }>();

  constructor(private readonly c: pg.Client) {}

  async brand(code: string, name: string, slug: string): Promise<string> {
    const r = await this.c.query<{ id: string }>(
      `INSERT INTO catalogue.brand (code, slug, name) VALUES ($1, $2, $3) RETURNING id`,
      [code, slug, name],
    );
    const id = r.rows[0]?.id ?? '';
    this.brands.set(code, { id, name });
    return id;
  }

  async group(code: string, name: string, slug: string, category: string): Promise<string> {
    const r = await this.c.query<{ id: string }>(
      `INSERT INTO catalogue.item_group (code, slug, name, category)
       VALUES ($1, $2, $3, $4) RETURNING id`,
      [code, slug, name, category],
    );
    const id = r.rows[0]?.id ?? '';
    this.groups.set(code, { id, name, category });
    return id;
  }

  /** Items in one statement; returns code -> id. */
  async items(items: readonly SeedItem[]): Promise<Map<string, string>> {
    const brand = (i: SeedItem) => this.brands.get(i.brand) ?? { id: '', name: '' };
    const group = (i: SeedItem) => this.groups.get(i.group) ?? { id: '', name: '', category: '' };
    const r = await this.c.query<{ id: string; code: string }>(
      `INSERT INTO catalogue.item (code, name, model, part_no, warranty, brand_id, group_id,
                                   created_on, nlc_incl_gst, nlc_from, search, specs, synced_at)
       SELECT v.c1, v.c2, v.c3, v.c4, v.c5, v.c6, v.c7, v.c8, v.c9, v.c10, v.c11, v.c12::jsonb,
              now()
         FROM unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::text[], $6::uuid[],
                     $7::uuid[], $8::date[], $9::numeric[], $10::date[], $11::text[],
                     $12::text[]) AS v(c1, c2, c3, c4, c5, c6, c7, c8, c9, c10, c11, c12)
       RETURNING id, code`,
      [
        items.map((i) => i.code),
        items.map((i) => i.name),
        items.map((i) => i.model ?? null),
        items.map((i) => i.partNo ?? null),
        items.map((i) => i.warranty ?? null),
        items.map((i) => brand(i).id),
        items.map((i) => group(i).id),
        items.map((i) => i.createdOn),
        items.map((i) => i.nlc),
        items.map((i) => i.nlcFrom ?? null),
        items.map((i) =>
          searchText([
            // As the sync (Ruling 436): the name's unit figures as canonical words first.
            i.rawSearch ? null : unitSearchWords(i.name, parseSpecs(group(i).name, i.name)),
            i.name,
            i.model,
            i.partNo,
            brand(i).name,
            group(i).name,
            group(i).category,
          ]),
        ),
        // As the sync stores them (Ruling 415).
        items.map((i) => {
          const s = parseSpecs(group(i).name, i.name);
          return s === null ? null : JSON.stringify(s);
        }),
      ],
    );
    return new Map(r.rows.map((row) => [row.code, row.id]));
  }

  /**
   * A stored photo, measured as the sync measures it (Ruling 433): good (1200 x 900 on white) by
   * default; `weak` gives it a coloured edge; `trim` stores a trimmed card picture.
   */
  async photo(
    itemId: string,
    ord: number,
    tag: string,
    o: { weak?: boolean; trim?: boolean } = {},
  ): Promise<string> {
    const full = fakeWebp(`full:${tag}`);
    const r = await this.c.query<{ id: string }>(
      `INSERT INTO catalogue.photo (item_id, ord, sha256, full_webp, thumb_webp, width, height,
                                    white_edge, trim_thumb_webp)
       VALUES ($1, $2, $3, $4, $5, 1200, 900, $6, $7) RETURNING id`,
      [
        itemId,
        ord,
        createHash('sha256').update(full).digest('hex'),
        full,
        fakeWebp(`thumb:${tag}`),
        o.weak ? 0.55 : 1,
        o.trim ? fakeWebp(`trim:${tag}`) : null,
      ],
    );
    return r.rows[0]?.id ?? '';
  }

  async syncedAt(at: string): Promise<void> {
    await this.c.query(
      `INSERT INTO catalogue.sync_state (id, synced_at, items) VALUES (true, $1, 0)
       ON CONFLICT (id) DO UPDATE SET synced_at = EXCLUDED.synced_at`,
      [at],
    );
  }

  async unsynced(): Promise<void> {
    await this.c.query('DELETE FROM catalogue.sync_state');
  }

  async boughtItem(firmId: string, code: string, lastOn: string): Promise<void> {
    await this.c.query(
      `INSERT INTO dealer.bought_item (firm_id, item_code, last_on) VALUES ($1, $2, $3)`,
      [firmId, code, lastOn],
    );
  }

  /** Removes every catalogue row (photos and price views cascade). */
  /** Ruling 408: a bestseller rank of a run computed at `at`. */
  async bestseller(code: string, rank: number, at: string): Promise<void> {
    await this.c.query(
      `INSERT INTO catalogue.bestseller (item_code, group_rank, computed_at) VALUES ($1, $2, $3)
       ON CONFLICT (item_code) DO UPDATE SET group_rank = $2, computed_at = $3`,
      [code, rank, at],
    );
  }

  /** Ruling 408: the code left the catalogue at `gone` and came back at `back`. */
  async presence(code: string, gone: string | null, back: string | null): Promise<void> {
    await this.c.query(
      `INSERT INTO catalogue.item_presence (code, gone_at, back_at) VALUES ($1, $2, $3)
       ON CONFLICT (code) DO UPDATE SET gone_at = $2, back_at = $3`,
      [code, gone, back],
    );
  }

  async clear(): Promise<void> {
    for (const t of [
      'item',
      'brand',
      'item_group',
      'sync_state',
      'search_miss',
      'bestseller',
      'item_presence',
    ])
      await this.c.query(`DELETE FROM catalogue.${t}`);
  }
}

/**
 * Past price views for a firm, written by the admin connection under the firm's RLS key
 * (portal_sync may only read and purge them; the API writes them).
 */
export async function seedPriceViews(
  admin: pg.Client,
  firmId: string,
  itemIds: readonly string[],
  viewedOn: string,
): Promise<void> {
  await admin.query('BEGIN');
  try {
    await admin.query(`SELECT set_config('app.dealer_id', $1, true)`, [firmId]);
    await admin.query(
      `INSERT INTO dealer.price_view (firm_id, item_id, viewed_on)
       SELECT $1, unnest($2::uuid[]), $3::date`,
      [firmId, itemIds, viewedOn],
    );
    await admin.query('COMMIT');
  } catch (err) {
    await admin.query('ROLLBACK');
    throw err;
  }
}
