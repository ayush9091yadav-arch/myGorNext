/**
 * Offers sync (plan 7, decisions 117-123): one SC-2 offers feed -> catalogue.offer*,
 * catalogue.bundle*.
 *
 * Gate: the raw JSON is walked for stock-like keys BEFORE the strict schema (decision 104); either
 * refusal (or a document the source refuses: bad signature, too large) rejects the whole run:
 * nothing is written, the old offers and bundles stay, and a severity-2 `offers_feed_rejected`
 * alert (reason + key paths, never values) is raised at most once in 24 hours. A network error
 * just fails the run.
 *
 * A good feed keeps every offer that is not over (IST today): an approved brand offer is always
 * shown, there is no tick (Ruling 337; an older feed's `showToPartners` is ignored), and only
 * bundles marked `showToPartners` (Sales Connect already filters; defence in depth). Every free
 * text is cleaned and checked (decision 118): an offer or bundle with markup, a link, a contact or
 * a banned word is
 * dropped from the run, the rest goes on, and one `offers_text_refused` alert a day names the
 * codes (never the text). Then ONE transaction upserts offers and bundles by code (their ids
 * stay, so links keep working), replaces their lines, line items and add-ons, deletes what the
 * feed no longer lists, and writes offer_sync_state last.
 *
 * The run holds a session advisory lock; a second run returns `busy`. Logs and alerts carry
 * counts, reasons and codes only, never an offer's text.
 */
import {
  type FeedBundle,
  type FeedOffer,
  type FeedOfferLine,
  OffersFeed,
  cleanText,
  istToday,
  plainTextProblem,
  stockKeysIn,
} from '@mygronext/shared';
import type pg from 'pg';
import type { Logger } from 'pino';
import { FeedRejected } from '../catalogue/source.js';
import { feedShrinks } from '../feed-guard.js';
import type { OffersSource } from './source.js';

const LOCK_KEY = 'offers_sync';
const ALERT_REPEAT_HOURS = 24;
const MAX_ALERT_PATHS = 10;
const MAX_ALERT_CODES = 20;
/** An unreachable feed this long after the last good run raises `offers_stale`. */
const STALE_ALERT_HOURS = 2;

export type OffersRun =
  | { outcome: 'ok'; offers: number; bundles: number; refused: number }
  | { outcome: 'rejected'; reason: string }
  | { outcome: 'busy' };

export interface OffersSyncDeps {
  pool: pg.Pool;
  source: OffersSource;
  log: Logger;
  now?: () => Date;
  /** CATALOGUE_ALLOW_SHRINK=true: the shrink guard is off (Ruling 549). */
  allowShrink?: boolean;
}

/**
 * A text cleaned for partners, or `false` when it may not be shown at all (decision 118).
 * `brand`: the brand's own offer text, where "scheme" is allowed (Ruling 337).
 */
function plain(text: string | null, brand = false): string | null | false {
  if (text === null) return null;
  const t = cleanText(text);
  if (t === '') return null;
  return plainTextProblem(t, { brandOfferText: brand }) === null ? t : false;
}

/** The offer with every text cleaned, or null when one text may not be shown. */
function cleanOffer(o: FeedOffer): FeedOffer | null {
  // the title and line texts are the brand's; the note to partners is GroNext's own words
  const title = plain(o.title, true);
  const note = plain(o.partnerNote);
  if (title === false || title === null || note === false) return null;
  const lines: FeedOfferLine[] = [];
  for (const l of o.lines) {
    const texts = {
      upiNote: plain(l.upiNote, true),
      cardLabel: plain(l.cardLabel, true),
      emiTenures: plain(l.emiTenures, true),
      banks: plain(l.banks, true),
      benefitText: plain(l.benefitText, true),
    };
    if (Object.values(texts).some((t) => t === false)) return null;
    lines.push({ ...l, ...(texts as Record<keyof typeof texts, string | null>) });
  }
  return { ...o, title, partnerNote: note, lines };
}

function cleanBundle(b: FeedBundle): FeedBundle | null {
  const addOns: FeedBundle['addOns'] = [];
  for (const a of b.addOns) {
    const name = plain(a.name);
    if (name === false || name === null) return null;
    addOns.push({ ...a, name });
  }
  return { ...b, addOns };
}

function duplicate(codes: string[]): boolean {
  return new Set(codes).size !== codes.length;
}

export class OffersSync {
  private readonly now: () => Date;

  constructor(private readonly deps: OffersSyncDeps) {
    this.now = deps.now ?? (() => new Date());
  }

  async run(): Promise<OffersRun> {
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
        log.info({ job: 'offers_sync', outcome: 'busy' }, 'offers sync already running');
        return { outcome: 'busy' };
      }
      return await this.locked(c);
    } finally {
      if (locked)
        await c.query('SELECT pg_advisory_unlock(hashtext($1))', [LOCK_KEY]).catch(() => undefined);
      c.release();
    }
  }

  private async locked(c: pg.PoolClient): Promise<OffersRun> {
    const now = this.now();
    let raw: unknown;
    try {
      raw = await this.deps.source.feed();
    } catch (err) {
      if (err instanceof FeedRejected) return this.reject(now, err.reason);
      // Unreachable (a 5xx, the network): no alert per run, but one when the offers on show
      // are getting old, before they are hidden at 24 hours (decision 123).
      await this.staleCheck(c, now);
      throw err;
    }
    const stock = stockKeysIn(raw);
    if (stock.length > 0) return this.reject(now, 'stock_key', stock);
    const parsed = OffersFeed.safeParse(raw);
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
    if (duplicate(feed.offers.map((o) => o.code)) || duplicate(feed.bundles.map((b) => b.code)))
      return this.reject(now, 'duplicate_code');

    // Not over (decision 119); bundles also ticked; then the plain-text check (118). Offers have
    // no tick: every approved offer Sales Connect sends is shown (Ruling 337).
    const today = istToday(now);
    const refused = { offers: [] as string[], bundles: [] as string[] };
    const offers: FeedOffer[] = [];
    for (const o of feed.offers) {
      if (o.validTo < today) continue;
      const clean = cleanOffer(o);
      if (clean === null) refused.offers.push(o.code);
      else offers.push(clean);
    }
    const bundles: FeedBundle[] = [];
    for (const b of feed.bundles) {
      if (!b.showToPartners || (b.validTo !== null && b.validTo < today)) continue;
      const clean = cleanBundle(b);
      if (clean === null) refused.bundles.push(b.code);
      else bundles.push(clean);
    }

    const held = await this.write(c, now, today, offers, bundles, refused, {
      confirmed: feed.emptyConfirmed === true,
    });
    if (held !== null) {
      this.deps.log.warn(
        { job: 'offers_sync', outcome: 'held', reason: 'shrunk', ...held },
        'offers feed held back',
      );
      await this.alert(now, 'offers_feed_rejected', { reason: 'shrunk', ...held });
      return { outcome: 'rejected', reason: 'shrunk' };
    }
    const dropped = refused.offers.length + refused.bundles.length;
    if (dropped > 0)
      await this.alert(now, 'offers_text_refused', {
        offers: refused.offers.slice(0, MAX_ALERT_CODES),
        bundles: refused.bundles.slice(0, MAX_ALERT_CODES),
      });
    this.deps.log.info(
      {
        job: 'offers_sync',
        outcome: 'ok',
        offers: offers.length,
        bundles: bundles.length,
        refused: dropped,
      },
      'offers synced',
    );
    return { outcome: 'ok', offers: offers.length, bundles: bundles.length, refused: dropped };
  }

  /**
   * Returns null when written, or the counts when the shrink guard held the run back (Ruling 549:
   * nothing written). An offer or bundle refused for its text keeps its stored row, lines and
   * add-ons (the last good words); one never stored is simply not added.
   */
  private async write(
    c: pg.PoolClient,
    now: Date,
    today: string,
    offers: FeedOffer[],
    bundles: FeedBundle[],
    refused: { offers: string[]; bundles: string[] },
    opts: { confirmed: boolean },
  ): Promise<{ before: number; kept: number } | null> {
    const O = offers;
    const B = bundles;
    try {
      await c.query('BEGIN');
      const stayO = (
        await c.query<{ code: string }>(
          'SELECT code FROM catalogue.offer WHERE code = ANY($1::text[])',
          [refused.offers],
        )
      ).rows.map((x) => x.code);
      const stayB = (
        await c.query<{ code: string }>(
          'SELECT code FROM catalogue.bundle WHERE code = ANY($1::text[])',
          [refused.bundles],
        )
      ).rows.map((x) => x.code);
      // Only what the new set would still keep counts: an offer past its end leaves by itself.
      const before = (
        await c.query<{ n: number }>(
          `SELECT (SELECT count(*) FROM catalogue.offer WHERE valid_to >= $1::date)::int
                + (SELECT count(*) FROM catalogue.bundle WHERE valid_to IS NULL OR valid_to >= $1::date)::int
                  AS n`,
          [today],
        )
      ).rows[0]!.n;
      const kept = O.length + B.length + stayO.length + stayB.length;
      if (
        feedShrinks({
          before,
          kept,
          emptyConfirmed: opts.confirmed,
          allowShrink: this.deps.allowShrink,
        })
      ) {
        await c.query('ROLLBACK');
        return { before, kept };
      }
      await c.query(
        `INSERT INTO catalogue.offer (code, brand_code, category, title, offer_type, audience,
                                      valid_from, valid_to, partner_note)
         SELECT * FROM unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::text[],
                              $6::text[], $7::date[], $8::date[], $9::text[])
         ON CONFLICT (code) DO UPDATE SET brand_code = EXCLUDED.brand_code,
           category = EXCLUDED.category, title = EXCLUDED.title,
           offer_type = EXCLUDED.offer_type, audience = EXCLUDED.audience,
           valid_from = EXCLUDED.valid_from, valid_to = EXCLUDED.valid_to,
           partner_note = EXCLUDED.partner_note`,
        [
          O.map((o) => o.code),
          O.map((o) => o.brand),
          O.map((o) => o.category),
          O.map((o) => o.title),
          O.map((o) => o.offerType),
          O.map((o) => o.audience),
          O.map((o) => o.validFrom),
          O.map((o) => o.validTo),
          O.map((o) => o.partnerNote),
        ],
      );
      await c.query('DELETE FROM catalogue.offer WHERE code <> ALL($1::text[])', [
        [...O.map((o) => o.code), ...stayO],
      ]);
      // Lines (and their items, by cascade) are replaced whole on every run, except those of an
      // offer refused for its text, which keep their last good lines.
      await c.query(
        'DELETE FROM catalogue.offer_line WHERE offer_id IN (SELECT id FROM catalogue.offer WHERE code <> ALL($1::text[]))',
        [stayO],
      );
      // Owner 28-11: a line with "Show to partners" unticked never reaches the app.
      const L = O.flatMap((o) =>
        o.lines
          .filter((l) => l.showToPartners !== false)
          .map((l, ord) => ({ code: o.code, ord, l })),
      );
      const n = (v: number | null) => (v === null ? null : String(v));
      const ids = await c.query<{ id: string; code: string; ord: number }>(
        `INSERT INTO catalogue.offer_line (offer_id, ord, applies_to, group_code, upi_cashback,
           upi_note, card_cashback, card_cashback_pct, card_label, emi_type, emi_tenures, banks,
           min_bill, slab_cashback, max_amount, benefit_text, line_from, line_to, partner_only,
           selected_only, dbd_pct)
         SELECT o.id, v.ord, v.applies_to, v.group_code, v.upi_cashback, v.upi_note,
                v.card_cashback, v.card_cashback_pct, v.card_label, v.emi_type, v.emi_tenures,
                v.banks, v.min_bill, v.slab_cashback, v.max_amount, v.benefit_text, v.line_from,
                v.line_to, v.partner_only, v.selected_only, v.dbd_pct
           FROM unnest($1::text[], $2::smallint[], $3::text[], $4::text[], $5::numeric[],
                       $6::text[], $7::numeric[], $8::numeric[], $9::text[], $10::text[],
                       $11::text[], $12::text[], $13::numeric[], $14::numeric[], $15::numeric[],
                       $16::text[], $17::date[], $18::date[], $19::boolean[], $20::boolean[], $21::numeric[])
                AS v(code, ord, applies_to, group_code, upi_cashback, upi_note, card_cashback,
                     card_cashback_pct, card_label, emi_type, emi_tenures, banks, min_bill,
                     slab_cashback, max_amount, benefit_text, line_from, line_to, partner_only,
                     selected_only, dbd_pct)
           JOIN catalogue.offer o ON o.code = v.code
         RETURNING id, (SELECT code FROM catalogue.offer WHERE id = offer_id) AS code, ord`,
        [
          L.map((x) => x.code),
          L.map((x) => x.ord),
          L.map((x) => x.l.appliesTo),
          L.map((x) => x.l.group),
          L.map((x) => n(x.l.upiCashback)),
          L.map((x) => x.l.upiNote),
          L.map((x) => n(x.l.cardCashback)),
          L.map((x) => n(x.l.cardCashbackPct)),
          L.map((x) => x.l.cardLabel),
          L.map((x) => x.l.emiType),
          L.map((x) => x.l.emiTenures),
          L.map((x) => x.l.banks),
          L.map((x) => n(x.l.minBill)),
          L.map((x) => n(x.l.slabCashback)),
          L.map((x) => n(x.l.maxAmount)),
          L.map((x) => x.l.benefitText),
          L.map((x) => x.l.lineFrom),
          L.map((x) => x.l.lineTo),
          L.map((x) => x.l.showToCustomers === false),
          L.map((x) => (x.l.onlyStores ?? []).length > 0),
          L.map((x) => n(x.l.dbdPct ?? null)),
        ],
      );
      const lineId = new Map(ids.rows.map((r) => [`${r.code}\n${r.ord}`, r.id]));
      const LI = L.flatMap((x) =>
        [...new Set(x.l.items)].map((item) => ({
          line: lineId.get(`${x.code}\n${x.ord}`) ?? '',
          item,
        })),
      );
      // Per-store targeting: the store card codes a line is limited to (deduped); replaced whole.
      const LS = L.flatMap((x) =>
        [...new Set(x.l.onlyStores ?? [])].map((card) => ({
          line: lineId.get(`${x.code}\n${x.ord}`) ?? '',
          card,
        })),
      );
      if (LS.length > 0)
        await c.query(
          `INSERT INTO catalogue.offer_line_store (line_id, card_code)
           SELECT * FROM unnest($1::uuid[], $2::text[])`,
          [LS.map((x) => x.line), LS.map((x) => x.card)],
        );
      if (LI.length > 0)
        await c.query(
          `INSERT INTO catalogue.offer_line_item (line_id, item_code)
           SELECT * FROM unnest($1::uuid[], $2::text[])`,
          [LI.map((x) => x.line), LI.map((x) => x.item)],
        );

      await c.query(
        `INSERT INTO catalogue.bundle (code, main_item_code, valid_from, valid_to)
         SELECT * FROM unnest($1::text[], $2::text[], $3::date[], $4::date[])
         ON CONFLICT (code) DO UPDATE SET main_item_code = EXCLUDED.main_item_code,
           valid_from = EXCLUDED.valid_from, valid_to = EXCLUDED.valid_to`,
        [
          B.map((b) => b.code),
          B.map((b) => b.mainItem),
          B.map((b) => b.validFrom),
          B.map((b) => b.validTo),
        ],
      );
      await c.query('DELETE FROM catalogue.bundle WHERE code <> ALL($1::text[])', [
        [...B.map((b) => b.code), ...stayB],
      ]);
      await c.query(
        'DELETE FROM catalogue.bundle_add_on WHERE bundle_id IN (SELECT id FROM catalogue.bundle WHERE code <> ALL($1::text[]))',
        [stayB],
      );
      const A = B.flatMap((b) => b.addOns.map((a, ord) => ({ code: b.code, ord, a })));
      await c.query(
        `INSERT INTO catalogue.bundle_add_on (bundle_id, ord, item_code, name, units, category)
         SELECT b.id, v.ord, v.item_code, v.name, v.units, v.category
           FROM unnest($1::text[], $2::smallint[], $3::text[], $4::text[], $5::smallint[], $6::text[])
                AS v(code, ord, item_code, name, units, category)
           JOIN catalogue.bundle b ON b.code = v.code`,
        [
          A.map((x) => x.code),
          A.map((x) => x.ord),
          A.map((x) => x.a.item),
          A.map((x) => x.a.name),
          A.map((x) => x.a.units),
          // Ruling 279: null when an older feed sends no category (the catalogue's is used then)
          A.map((x) => x.a.category ?? null),
        ],
      );
      // Last write of the transaction: the offers' as-of time (decision 123).
      await c.query(
        `INSERT INTO catalogue.offer_sync_state (id, synced_at, offers, bundles)
         VALUES (true, $1, $2, $3)
         ON CONFLICT (id) DO UPDATE SET synced_at = EXCLUDED.synced_at,
           offers = EXCLUDED.offers, bundles = EXCLUDED.bundles`,
        [now, O.length + stayO.length, B.length + stayB.length],
      );
      await c.query('COMMIT');
      return null;
    } catch (err) {
      await c.query('ROLLBACK').catch(() => undefined);
      throw err;
    }
  }

  /** `offers_stale` (once a day) when the last good run is over STALE_ALERT_HOURS old. */
  private async staleCheck(c: pg.PoolClient, now: Date): Promise<void> {
    const r = await c.query<{ synced_at: Date }>(
      'SELECT synced_at FROM catalogue.offer_sync_state WHERE id',
    );
    const at = r.rows[0]?.synced_at;
    if (at === undefined || now.getTime() - at.getTime() <= STALE_ALERT_HOURS * 3_600_000) return;
    await this.alert(now, 'offers_stale', { lastGoodRun: at.toISOString() });
  }

  private async reject(now: Date, reason: string, paths?: string[]): Promise<OffersRun> {
    const detail: Record<string, unknown> = { reason };
    if (paths !== undefined)
      detail['paths'] = paths.slice(0, MAX_ALERT_PATHS).map((p) => p.slice(0, 200));
    this.deps.log.warn({ job: 'offers_sync', outcome: 'rejected', reason }, 'offers feed rejected');
    await this.alert(now, 'offers_feed_rejected', detail);
    return { outcome: 'rejected', reason };
  }

  /** One alert of this code per 24 hours (severity 2). */
  private async alert(now: Date, code: string, detail: Record<string, unknown>): Promise<void> {
    await this.deps.pool.query(
      `INSERT INTO audit.alert (at, severity, code, detail)
       SELECT $1, 2, $2::text, $3::jsonb
        WHERE NOT EXISTS (
          SELECT 1 FROM audit.alert
           WHERE code = $2::text AND at > $1::timestamptz - make_interval(hours => $4))`,
      [now, code, JSON.stringify(detail), ALERT_REPEAT_HOURS],
    );
  }
}
