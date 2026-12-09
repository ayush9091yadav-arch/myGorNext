/**
 * Catalogue sync (plan 6, decisions 104-106, 110): one SC-2 feed -> the catalogue.* tables.
 *
 * Gate (decision 104): the raw JSON is walked for stock-like keys BEFORE the strict schema, and
 * either refusal (or a document the source itself refuses: bad signature, too large) rejects the
 * whole run: nothing is written, the old catalogue stays, and a severity-2
 * `catalogue_feed_rejected` alert (reason + key paths, never values) is raised at most once in
 * 24 hours. A network error just fails the run (the job logs it); the next tick tries again.
 *
 * A good feed keeps only Enabled items of a listed group and a listed brand (Sales Connect
 * already filters; this is defence in depth), and only items whose category is IT, CE or SDA
 * (Ruling 280: anything else is never shown, not shown as unorderable): the item's own from the
 * feed, else its group's (Ruling 281). Nothing is filtered or ordered on stock: the feed
 * cannot even carry it. Photos are fetched and re-encoded before the transaction; a photo whose
 * source reference and source bytes are unchanged keeps its row (and id, so browser caches stay
 * valid); a photo the source refuses is skipped, one whose fetch fails for a transient reason
 * keeps its stored row. A feed that would empty or halve the catalogue is rejected (`shrunk`).
 * An item's optional `hp` object (feed v1.1) is validated per item and kept only with links on
 * HP_CONTENT_HOSTS; a bad one drops only that item's HP content. Then ONE transaction upserts brands, groups and items
 * by code, deletes what the feed no longer lists (photos and price views cascade), writes the
 * photos, purges price views older than 31 days, and writes sync_state last, so a reader sees
 * the old catalogue or the new one, never a mix.
 *
 * The whole run holds a session advisory lock: a second run (the dev script beside the worker,
 * say) returns `busy` instead of interleaving. Logs and alerts carry counts and reasons only,
 * never a product name, a photo reference or a price.
 */
import { createHash } from 'node:crypto';
import {
  CATEGORY_NAMES,
  CatalogueFeed,
  type CategoryCode,
  istToday,
  normaliseSearchText,
  HP_CONTENT_HOSTS_DEFAULT,
  type HpContent,
  hpUrls,
  parseHp,
  parseSpecs,
  restrictHpHosts,
  stockKeysIn,
  unitSearchWords,
} from '@mygronext/shared';
import type pg from 'pg';
import type { Logger } from 'pino';
import { staleAlert } from '../feed-stale.js';
import { type EncodedPhoto, PhotoRejected, reencode } from './photos.js';
import { type CatalogueSource, FeedRejected, PhotoRefused } from './source.js';

const LOCK_KEY = 'catalogue_sync';
const ALERT_REPEAT_HOURS = 24;
const MAX_PHOTOS = 6;
/** Price views (an audit log, Ruling 114) are kept 31 days. */
const PRICE_VIEW_DAYS = 31;
const MAX_ALERT_PATHS = 10;

/** Migration 089 refuses an hp over 64 KB (as jsonb text); one over this many bytes of JSON is dropped. */
export const HP_MAX_JSON_BYTES = 48 * 1024;

/** A lone UTF-16 surrogate: jsonb refuses it, so it is stripped from every string. */
const LONE_SURROGATE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g;
/** An escaped NUL (not an escaped backslash followed by "u0000"): jsonb refuses it. */
const NUL_ESCAPE = /(?<!\\)(?:\\\\)*\\u0000/;
/**
 * Shrink guard: a good feed that keeps no item at all, or fewer than SHRINK_FLOOR of the last
 * good run's items when that run had at least SHRINK_MIN_ITEMS, is rejected (reason `shrunk`)
 * unless CATALOGUE_ALLOW_SHRINK is set. A half-empty export would otherwise delete the
 * catalogue, and with each deleted item its price views (ON DELETE CASCADE): an item that comes
 * back later has a new id, so its price-view history starts again. One bad export must not do that.
 */
const SHRINK_FLOOR = 0.5;
/** Ruling 408: how long a gone item code's leave time is kept. */
export const PRESENCE_KEEP_DAYS = 365;
const SHRINK_MIN_ITEMS = 20;

export type CatalogueRun =
  | {
      outcome: 'ok';
      items: number;
      photos: { encoded: number; kept: number; skipped: number };
    }
  | { outcome: 'rejected'; reason: string }
  | { outcome: 'busy' };

export interface CatalogueSyncDeps {
  pool: pg.Pool;
  source: CatalogueSource;
  log: Logger;
  now?: () => Date;
  /** CATALOGUE_ALLOW_SHRINK: let a feed through that empties or halves the catalogue. */
  allowShrink?: boolean;
  /** HP_CONTENT_HOSTS: the hosts HP picture, document and video links may name. */
  hpHosts?: readonly string[];
}

type Feed = CatalogueFeed;
type FeedItem = Feed['items'][number];

interface Named {
  code: string;
  slug: string;
  name: string;
}

interface ExistingPhoto {
  id: string;
  ord: number;
  sourceRef: string | null;
  sha256: string;
}

type PlannedPhoto =
  | { kind: 'keep'; id: string; ref: string; fromOrd: number }
  | { kind: 'new'; ref: string; enc: EncodedPhoto };

/**
 * Lower-case letters and digits of every part, everything else a single space (decision 108):
 * the shared `normaliseSearchText`, the same function the API normalises a query with (Ruling
 * 395). The stored text is not stemmed; the query side matches a word or its stem.
 */
export function searchText(parts: (string | null)[]): string {
  return normaliseSearchText(parts.filter((p): p is string => p !== null).join(' '));
}

function slugBase(name: string, code: string): string {
  const s = (v: string) =>
    v
      .normalize('NFKD')
      .replace(/\p{M}+/gu, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 52)
      .replace(/-+$/, '');
  return s(name) || s(code) || 'x';
}

/** URL slugs from names, unique within the run, in code order (stable across runs). */
function withSlugs(rows: { code: string; name: string }[]): Map<string, Named> {
  const taken = new Set<string>();
  const out = new Map<string, Named>();
  for (const r of [...rows].sort((a, b) => (a.code < b.code ? -1 : a.code > b.code ? 1 : 0))) {
    const base = slugBase(r.name, r.code);
    let slug = base;
    for (let n = 2; taken.has(slug); n++) slug = `${base}-${n}`;
    taken.add(slug);
    out.set(r.code, { code: r.code, slug, name: r.name });
  }
  return out;
}

function categoryOf(raw: string | null): CategoryCode {
  const c = (raw ?? '').trim().toUpperCase();
  return c === 'IT' || c === 'CE' || c === 'SDA' ? c : 'OTHER';
}

/**
 * The category's searchable words: its code and display name, but nothing for OTHER (its code
 * "other" would make every search for "other ..." match the whole OTHER category).
 */
function categorySearch(c: CategoryCode): string | null {
  return c === 'OTHER' ? null : c === 'IT' ? 'IT' : `${c} ${CATEGORY_NAMES[c]}`;
}

/** A photo the source or the decoder refused (as opposed to a fetch that may work next time). */
function refused(err: unknown): boolean {
  return err instanceof PhotoRefused || err instanceof PhotoRejected;
}

function hpLinkCount(hp: HpContent): number {
  return hpUrls(hp).length;
}

function duplicate(codes: string[]): boolean {
  return new Set(codes).size !== codes.length;
}

export class CatalogueSync {
  private readonly now: () => Date;

  constructor(private readonly deps: CatalogueSyncDeps) {
    this.now = deps.now ?? (() => new Date());
  }

  async run(): Promise<CatalogueRun> {
    const { pool, log } = this.deps;
    const c = await pool.connect();
    let locked = false;
    try {
      locked = (
        await c.query<{ ok: boolean }>('SELECT pg_try_advisory_lock(hashtext($1)) AS ok', [
          LOCK_KEY,
        ])
      ).rows[0]!.ok;
      if (!locked) {
        log.info({ job: 'catalogue_sync', outcome: 'busy' }, 'catalogue sync already running');
        return { outcome: 'busy' };
      }
      return await this.locked(c);
    } finally {
      if (locked)
        await c.query('SELECT pg_advisory_unlock(hashtext($1))', [LOCK_KEY]).catch(() => undefined);
      c.release();
    }
  }

  private async locked(c: pg.PoolClient): Promise<CatalogueRun> {
    const now = this.now();
    let raw: unknown;
    try {
      raw = await this.deps.source.feed();
    } catch (err) {
      if (err instanceof FeedRejected) return this.reject(now, err.reason);
      // Ruling 549 (worker review finding 2): unreachable (a 5xx, the network) fails the run (the
      // job watch counts it) and, once the prices on show are 6 hours old, raises
      // `catalogue_stale` (the feed-stale watch raises it too, whatever the cause).
      await staleAlert(c, now, 'catalogue').catch((e: unknown) =>
        this.deps.log.warn(
          { job: 'catalogue_sync', reason: e instanceof Error ? e.constructor.name : 'unknown' },
          'catalogue stale check failed',
        ),
      );
      throw err;
    }

    const stock = stockKeysIn(raw);
    if (stock.length > 0) return this.reject(now, 'stock_key', stock);
    const parsed = CatalogueFeed.safeParse(raw);
    if (!parsed.success)
      return this.reject(
        now,
        'bad_shape',
        parsed.error.issues.flatMap((i) => {
          const at = i.path.map(String).join('.');
          return i.code === 'unrecognized_keys'
            ? i.keys.map((k) => (at ? `${at}.${k}` : k))
            : [at || '(root)'];
        }),
      );
    const feed = parsed.data;
    if (
      duplicate(feed.items.map((i) => i.code)) ||
      duplicate(feed.brands.map((b) => b.code)) ||
      duplicate(feed.groups.map((g) => g.code))
    )
      return this.reject(now, 'duplicate_code');
    // The feed names the host its photos come from: it must be one this worker allows.
    if (!this.deps.source.photoHosts.includes(feed.photoHost.toLowerCase()))
      return this.reject(now, 'photo_host');

    // Defence in depth (decision 104): listed brand, listed group, Enabled. Ruling 280 (owner
    // 22-11, amends 278 and B2): and a category of IT, CE or SDA. Any other item is not stored
    // at all, so on every partner surface it is exactly an item that never existed (an item
    // already stored is deleted like one gone from the feed), and an emptied group goes too.
    // Ruling 281: the category is the item's own when the feed sends it (Sales Connect's
    // per-item rule), else its group's (an older feed).
    const brands = new Map(feed.brands.filter((b) => b.listed).map((b) => [b.code, b]));
    const groups = new Map(feed.groups.filter((g) => g.listed).map((g) => [g.code, g]));
    const category = new Map([...groups.values()].map((g) => [g.code, categoryOf(g.category)]));
    const itemCategory = (i: FeedItem): CategoryCode =>
      i.category ?? category.get(i.group) ?? 'OTHER';
    const items = feed.items.filter(
      (i) =>
        i.displayStatus === 'Enabled' &&
        brands.has(i.brand) &&
        groups.has(i.group) &&
        itemCategory(i) !== 'OTHER',
    );
    const usedBrands = withSlugs(
      [...new Set(items.map((i) => i.brand))].map((b) => brands.get(b)!),
    );
    const usedGroups = withSlugs(
      [...new Set(items.map((i) => i.group))].map((g) => groups.get(g)!),
    );
    if (this.deps.allowShrink !== true && (await this.shrinks(c, items.length)))
      return this.reject(now, 'shrunk');

    const { plans, counts } = await this.planPhotos(c, items);
    const hp = this.hpOf(items);
    await this.write(c, now, items, usedBrands, usedGroups, category, itemCategory, plans, hp);
    this.deps.log.info(
      { job: 'catalogue_sync', outcome: 'ok', items: items.length, ...counts },
      'catalogue synced',
    );
    return { outcome: 'ok', items: items.length, photos: counts };
  }

  /**
   * Feed v1.1: each item's HP content, by code (null: none). A bad `hp` object drops only that
   * item's HP part (counted in one log line, paths only); a picture, document or video link on a
   * host outside HP_CONTENT_HOSTS is dropped, the rest of the object stays.
   */
  private hpOf(items: FeedItem[]): Map<string, string | null> {
    const hosts = this.deps.hpHosts ?? HP_CONTENT_HOSTS_DEFAULT;
    const out = new Map<string, string | null>();
    let invalid = 0;
    let linksDropped = 0;
    const paths: string[] = [];
    for (const i of items) {
      const r = parseHp(i.hp);
      if (!r.ok) {
        invalid++;
        if (paths.length < MAX_ALERT_PATHS) paths.push(...r.issues.slice(0, 3));
        out.set(i.code, null);
      } else if (r.hp === null) out.set(i.code, null);
      else {
        const kept = restrictHpHosts(r.hp, hosts);
        linksDropped += hpLinkCount(r.hp) - hpLinkCount(kept);
        const json = JSON.stringify(kept, (_k, v: unknown) =>
          typeof v === 'string' ? v.replace(LONE_SURROGATE, '') : v,
        );
        // One item that jsonb would refuse must not fail the whole catalogue upsert.
        if (Buffer.byteLength(json) > HP_MAX_JSON_BYTES || NUL_ESCAPE.test(json)) {
          this.deps.log.warn(
            {
              job: 'catalogue_sync',
              item: i.code,
              reason: NUL_ESCAPE.test(json) ? 'nul' : 'too_big',
              bytes: Buffer.byteLength(json),
            },
            'catalogue hp content dropped for an item (refused by the database)',
          );
          out.set(i.code, null);
        } else out.set(i.code, json);
      }
    }
    if (invalid > 0 || linksDropped > 0)
      this.deps.log.warn(
        { job: 'catalogue_sync', hpInvalid: invalid, hpLinksDropped: linksDropped, paths },
        'catalogue hp content dropped',
      );
    return out;
  }

  private async shrinks(c: pg.PoolClient, kept: number): Promise<boolean> {
    if (kept === 0) return true;
    const r = await c.query<{ items: number }>('SELECT items FROM catalogue.sync_state WHERE id');
    const before = r.rows[0]?.items ?? 0;
    return before >= SHRINK_MIN_ITEMS && kept < before * SHRINK_FLOOR;
  }

  /**
   * Fetch every photo; re-encode only a new reference or changed bytes. A fetch that fails for
   * a transient reason (a timeout, a 5xx, the network) keeps the stored photo of that reference
   * as it is; only a refusal (PhotoRefused / PhotoRejected) or a reference gone from the feed
   * drops it.
   */
  private async planPhotos(
    c: pg.PoolClient,
    items: FeedItem[],
  ): Promise<{
    plans: Map<string, PlannedPhoto[]>;
    counts: { encoded: number; kept: number; skipped: number };
  }> {
    const existing = new Map<string, ExistingPhoto[]>();
    const rows = await c.query<{
      code: string;
      id: string;
      ord: number;
      source_ref: string | null;
      sha256: string;
    }>(
      `SELECT i.code, p.id, p.ord, p.source_ref, p.sha256
         FROM catalogue.photo p JOIN catalogue.item i ON i.id = p.item_id`,
    );
    for (const r of rows.rows) {
      const list = existing.get(r.code) ?? [];
      list.push({ id: r.id, ord: r.ord, sourceRef: r.source_ref, sha256: r.sha256 });
      existing.set(r.code, list);
    }

    const counts = { encoded: 0, kept: 0, skipped: 0 };
    const plans = new Map<string, PlannedPhoto[]>();
    for (const item of items) {
      const had = existing.get(item.code) ?? [];
      const used = new Set<string>();
      const plan: PlannedPhoto[] = [];
      for (const ref of [...new Set(item.photos)].slice(0, MAX_PHOTOS)) {
        let bytes: Buffer;
        try {
          bytes = await this.deps.source.photo(ref);
        } catch (err) {
          const stored = refused(err)
            ? undefined
            : had.find((e) => !used.has(e.id) && e.sourceRef === ref);
          if (stored !== undefined) {
            used.add(stored.id);
            plan.push({ kind: 'keep', id: stored.id, ref, fromOrd: stored.ord });
            counts.kept++;
          } else counts.skipped++;
          this.skipped(err);
          continue;
        }
        const sha = createHash('sha256').update(bytes).digest('hex');
        const same = had.find((e) => !used.has(e.id) && e.sourceRef === ref && e.sha256 === sha);
        if (same !== undefined) {
          used.add(same.id);
          plan.push({ kind: 'keep', id: same.id, ref, fromOrd: same.ord });
          counts.kept++;
          continue;
        }
        try {
          plan.push({ kind: 'new', ref, enc: await reencode(bytes) });
          counts.encoded++;
        } catch (err) {
          counts.skipped++;
          this.skipped(err);
        }
      }
      plans.set(item.code, plan);
    }
    return { plans, counts };
  }

  private skipped(err: unknown): void {
    const reason =
      err instanceof Error && 'reason' in err && typeof err.reason === 'string'
        ? err.reason
        : err instanceof Error
          ? err.constructor.name
          : 'unknown';
    this.deps.log.debug({ job: 'catalogue_sync', reason }, 'catalogue photo skipped');
  }

  private async write(
    c: pg.PoolClient,
    now: Date,
    items: FeedItem[],
    brands: Map<string, Named>,
    groups: Map<string, Named>,
    category: Map<string, CategoryCode>,
    itemCategory: (i: FeedItem) => CategoryCode,
    plans: Map<string, PlannedPhoto[]>,
    hp: Map<string, string | null>,
  ): Promise<void> {
    const B = [...brands.values()];
    const G = [...groups.values()];
    try {
      await c.query('BEGIN');
      // Slugs may move between rows in one run (a rename): clear them to the row id first.
      await c.query('UPDATE catalogue.brand SET slug = id::text');
      await c.query('UPDATE catalogue.item_group SET slug = id::text');
      await c.query(
        `INSERT INTO catalogue.brand (code, slug, name)
         SELECT * FROM unnest($1::text[], $2::text[], $3::text[])
         ON CONFLICT (code) DO UPDATE SET slug = EXCLUDED.slug, name = EXCLUDED.name`,
        [B.map((b) => b.code), B.map((b) => b.slug), B.map((b) => b.name)],
      );
      await c.query(
        `INSERT INTO catalogue.item_group (code, slug, name, category)
         SELECT * FROM unnest($1::text[], $2::text[], $3::text[], $4::text[])
         ON CONFLICT (code) DO UPDATE SET slug = EXCLUDED.slug, name = EXCLUDED.name,
           category = EXCLUDED.category`,
        [
          G.map((g) => g.code),
          G.map((g) => g.slug),
          G.map((g) => g.name),
          G.map((g) => category.get(g.code) ?? 'OTHER'),
        ],
      );

      const I = items;
      // Ruling 408: an item code coming back into the catalogue (it left it before: out of
      // stock under Ruling 340, or hidden) is "Back in stock" for BACK_DAYS days.
      await c.query(
        `UPDATE catalogue.item_presence p SET back_at = $2
          WHERE p.code = ANY($1::text[]) AND p.gone_at IS NOT NULL
            AND (p.back_at IS NULL OR p.back_at < p.gone_at)
            AND NOT EXISTS (SELECT 1 FROM catalogue.item i WHERE i.code = p.code)`,
        [I.map((i) => i.code), now],
      );
      // Ruling 415: key specs from the item name, by its group's name (null: none read).
      const specsOf = I.map((i) => parseSpecs(groups.get(i.group)?.name ?? '', i.name));
      await c.query(
        `INSERT INTO catalogue.item (code, name, model, part_no, warranty, brand_id, group_id,
                                     created_on, nlc_incl_gst, nlc_from, search, synced_at,
                                     category, specs, hp)
         SELECT v.code, v.name, v.model, v.part_no, v.warranty, b.id, g.id, v.created_on, v.nlc,
                v.nlc_from, v.search, $12, v.category, v.specs::jsonb, v.hp::jsonb
           FROM unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::text[], $6::text[],
                       $7::text[], $8::date[], $9::numeric[], $10::date[], $11::text[],
                       $13::text[], $14::text[], $15::text[])
                AS v(code, name, model, part_no, warranty, brand, grp, created_on, nlc, nlc_from,
                     search, category, specs, hp)
           JOIN catalogue.brand b ON b.code = v.brand
           JOIN catalogue.item_group g ON g.code = v.grp
         ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name, model = EXCLUDED.model,
           part_no = EXCLUDED.part_no, warranty = EXCLUDED.warranty,
           brand_id = EXCLUDED.brand_id, group_id = EXCLUDED.group_id,
           created_on = EXCLUDED.created_on, nlc_incl_gst = EXCLUDED.nlc_incl_gst,
           nlc_from = EXCLUDED.nlc_from, search = EXCLUDED.search, synced_at = EXCLUDED.synced_at,
           category = EXCLUDED.category, specs = EXCLUDED.specs, hp = EXCLUDED.hp`,
        [
          I.map((i) => i.code),
          I.map((i) => i.name),
          I.map((i) => i.model),
          I.map((i) => i.partNo),
          I.map((i) => i.warranty),
          I.map((i) => i.brand),
          I.map((i) => i.group),
          I.map((i) => i.createdOn),
          I.map((i) => i.nlc),
          I.map((i) => i.nlcFrom),
          I.map((i, k) =>
            searchText([
              // Ruling 436: the name's unit figures as one canonical word each ("7.0KG" = 7kg).
              unitSearchWords(i.name, specsOf[k]),
              i.name,
              i.model,
              i.partNo,
              brands.get(i.brand)?.name ?? null,
              groups.get(i.group)?.name ?? null,
              categorySearch(itemCategory(i)),
            ]),
          ),
          now,
          I.map((i) => itemCategory(i)),
          specsOf.map((specs) => (specs === null ? null : JSON.stringify(specs))),
          I.map((i) => hp.get(i.code) ?? null),
        ],
      );
      // Gone from the feed: deleted, their photos and price views with them (ON DELETE CASCADE).
      // Ruling 408: when each code left is remembered (codes and times only), for a year.
      await c.query(
        `WITH gone AS (DELETE FROM catalogue.item WHERE code <> ALL($1::text[]) RETURNING code)
         INSERT INTO catalogue.item_presence (code, gone_at) SELECT code, $2 FROM gone
         ON CONFLICT (code) DO UPDATE SET gone_at = EXCLUDED.gone_at`,
        [I.map((i) => i.code), now],
      );
      await c.query(
        `DELETE FROM catalogue.item_presence p
          WHERE GREATEST(p.gone_at, p.back_at) < $1::timestamptz - make_interval(days => $2)
            AND NOT EXISTS (SELECT 1 FROM catalogue.item i WHERE i.code = p.code)`,
        [now, PRESENCE_KEEP_DAYS],
      );
      await c.query('DELETE FROM catalogue.brand WHERE code <> ALL($1::text[])', [
        B.map((b) => b.code),
      ]);
      await c.query('DELETE FROM catalogue.item_group WHERE code <> ALL($1::text[])', [
        G.map((g) => g.code),
      ]);

      await this.writePhotos(c, plans);

      await c.query(`DELETE FROM dealer.price_view WHERE viewed_on < $1::date - $2::int`, [
        istToday(now),
        PRICE_VIEW_DAYS,
      ]);
      // Last write of the transaction: the catalogue's as-of time (decision 110).
      await c.query(
        `INSERT INTO catalogue.sync_state (id, synced_at, items) VALUES (true, $1, $2)
         ON CONFLICT (id) DO UPDATE SET synced_at = EXCLUDED.synced_at, items = EXCLUDED.items`,
        [now, I.length],
      );
      await c.query('COMMIT');
    } catch (err) {
      await c.query('ROLLBACK').catch(() => undefined);
      throw err;
    }
  }

  private async writePhotos(c: pg.PoolClient, plans: Map<string, PlannedPhoto[]>): Promise<void> {
    const keep: string[] = [];
    const moved: { id: string; ord: number }[] = [];
    for (const plan of plans.values())
      plan.forEach((p, ord) => {
        if (p.kind !== 'keep') return;
        keep.push(p.id);
        if (p.fromOrd !== ord) moved.push({ id: p.id, ord });
      });
    // Every photo not kept: replaced, dropped from the feed, or failed this run.
    await c.query('DELETE FROM catalogue.photo WHERE id <> ALL($1::uuid[])', [keep]);
    // A kept photo whose position changed moves in place. (item_id, ord) is DEFERRABLE
    // INITIALLY DEFERRED (021), so swaps and rotations are checked once, at COMMIT.
    if (moved.length > 0)
      await c.query(
        `UPDATE catalogue.photo p SET ord = m.ord
           FROM unnest($1::uuid[], $2::smallint[]) AS m(id, ord)
          WHERE p.id = m.id`,
        [moved.map((m) => m.id), moved.map((m) => m.ord)],
      );
    for (const [code, plan] of plans)
      for (const [ord, p] of plan.entries()) {
        if (p.kind !== 'new') continue;
        await c.query(
          `INSERT INTO catalogue.photo (item_id, ord, sha256, source_ref, full_webp, thumb_webp,
                                        width, height, white_edge, trim_thumb_webp)
           SELECT i.id, $2, $3, $4, $5, $6, $7, $8, $9, $10 FROM catalogue.item i WHERE i.code = $1`,
          [
            code,
            ord,
            p.enc.sha256,
            p.ref,
            p.enc.full,
            p.enc.thumb,
            p.enc.width,
            p.enc.height,
            p.enc.whiteEdge,
            p.enc.trimThumb,
          ],
        );
      }
  }

  private async reject(now: Date, reason: string, paths?: string[]): Promise<CatalogueRun> {
    const detail: Record<string, unknown> = { reason };
    if (paths !== undefined)
      detail['paths'] = paths.slice(0, MAX_ALERT_PATHS).map((p) => p.slice(0, 200));
    this.deps.log.warn(
      { job: 'catalogue_sync', outcome: 'rejected', reason },
      'catalogue feed rejected',
    );
    await this.deps.pool.query(
      `INSERT INTO audit.alert (at, severity, code, detail)
       SELECT $1, 2, 'catalogue_feed_rejected', $2::jsonb
        WHERE NOT EXISTS (
          SELECT 1 FROM audit.alert
           WHERE code = 'catalogue_feed_rejected'
             AND at > $1::timestamptz - make_interval(hours => $3))`,
      [now, JSON.stringify(detail), ALERT_REPEAT_HOURS],
    );
    return { outcome: 'rejected', reason };
  }
}
