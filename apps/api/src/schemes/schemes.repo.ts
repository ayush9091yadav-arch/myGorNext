import {
  type SchemeCard,
  type SchemeChip,
  type SchemeCartHint,
  type SchemeDetail,
  type SchemeFacts,
  type SchemeItemView,
  type SchemeKind,
  type SchemeLedgerLine,
  type SchemePhoto,
  type SchemePopup,
  type SchemeProgressFacts,
  type SchemeRewardChoice,
  type SchemeSlabFacts,
  type SchemeSlabView,
  SCHEME_ENDING_DAYS,
  SCHEME_EFFECT_LABEL,
  SCHEMES_STALE_HOURS,
  popupWords,
  rewardStatusText,
  schemeDaysLeft,
  schemeGoal,
  schemeHeadline,
  schemeMilestone,
  letterUrlOk,
  schemePopupId,
  schemeRewardValue,
  slabLabel,
  slabReward,
  specValue,
} from '@mygronext/shared';
import type { DealerTx } from '../scope/dealer-db.service.js';

/*
 * GroNext Schemes reads (docs/schemes-contract.md). catalogue.scheme* are the same for everyone
 * and are reached ONLY through dealer.scheme_progress, whose forced RLS key is the session firm:
 * a firm sees a scheme exactly when Sales Connect sent it a progress row (eligibility is decided
 * there, never here). Everything below is a bound parameter; `today` is IST today. Nothing here
 * selects a column the feed does not carry (no NLC, cost, funding, deviation, approver).
 */

export const SCHEMES_STALE_AFTER_MS = SCHEMES_STALE_HOURS * 60 * 60 * 1000;

/** The last good schemes run, or null before the first one (schemes are off). */
export async function schemesAsOf(tx: DealerTx): Promise<Date | null> {
  const r = await tx.query<{ synced_at: Date }>(
    'SELECT synced_at FROM catalogue.scheme_sync_state WHERE id',
  );
  return r.rows[0]?.synced_at ?? null;
}

interface Row {
  id: string;
  code: string;
  title: string;
  kind: SchemeKind;
  status: 'active' | 'paused';
  brand: string | null;
  category: 'IT' | 'CE' | 'SDA' | null;
  valid_from: string;
  valid_to: string;
  terms: string[];
  letter_url: string | null;
  limit_scope: 'none' | 'per_partner' | 'per_partner_product';
  limit_qty: number | null;
  limit_counts: 'units' | 'orders';
  units: number;
  value: number;
  current_slab: number | null;
  next_gap_units: number | null;
  next_gap_value: number | null;
  blocks_done: number;
  blocks_waiting_choice: number;
  earned_amount: number;
  on_hold_amount: number;
  adjusted_amount: number;
  reward_choice: SchemeRewardChoice | null;
  settled: boolean;
  updated_at: Date;
  progress_id: string;
}

interface SlabRow {
  scheme_id: string;
  from_qty: number | null;
  to_qty: number | null;
  from_value: number | null;
  support_per_unit: number | null;
  block_size: number | null;
  free_qty: number | null;
  free_item_name: string | null;
  reward_text: string | null;
  cn_amount: number | null;
}

/** The scheme and this firm's progress, for every scheme the firm is eligible for (RLS). */
const SELECT_ROWS = `
  SELECT s.id, s.code, s.title, s.kind, s.status, s.brand, s.category,
         to_char(s.valid_from, 'YYYY-MM-DD') AS valid_from,
         to_char(s.valid_to, 'YYYY-MM-DD') AS valid_to,
         s.terms, s.letter_url, s.limit_scope, s.limit_qty, s.limit_counts,
         p.id AS progress_id, p.units, p.value::float8 AS value, p.current_slab,
         p.next_gap_units, p.next_gap_value::float8 AS next_gap_value, p.blocks_done,
         p.blocks_waiting_choice, p.earned_amount::float8 AS earned_amount,
         p.on_hold_amount::float8 AS on_hold_amount,
         p.adjusted_amount::float8 AS adjusted_amount, p.reward_choice, p.settled, p.updated_at
    FROM dealer.scheme_progress p
    JOIN catalogue.scheme s ON s.id = p.scheme_id`;

async function slabsOf(tx: DealerTx, ids: string[]): Promise<Map<string, SchemeSlabFacts[]>> {
  const out = new Map<string, SchemeSlabFacts[]>();
  if (ids.length === 0) return out;
  const r = await tx.query<SlabRow>(
    `SELECT scheme_id, from_qty, to_qty, from_value::float8 AS from_value,
            support_per_unit::float8 AS support_per_unit, block_size, free_qty, free_item_name,
            reward_text, cn_amount::float8 AS cn_amount
       FROM catalogue.scheme_slab WHERE scheme_id = ANY($1::uuid[]) ORDER BY scheme_id, ord`,
    [ids],
  );
  for (const x of r.rows) {
    const list = out.get(x.scheme_id) ?? [];
    list.push({
      fromQty: x.from_qty,
      toQty: x.to_qty,
      fromValue: x.from_value,
      supportPerUnit: x.support_per_unit,
      blockSize: x.block_size,
      freeQty: x.free_qty,
      freeItemName: x.free_item_name,
      rewardText: x.reward_text,
      cnAmount: x.cn_amount,
    });
    out.set(x.scheme_id, list);
  }
  return out;
}

/**
 * The photos of these schemes, in display order, as the card shows them (id, caption, size of the
 * wide copy). catalogue.scheme_photo is under RLS through the firm's own scheme progress, so only
 * a scheme this firm has can ever give a photo here.
 */
async function photosOf(tx: DealerTx, ids: string[]): Promise<Map<string, SchemePhoto[]>> {
  const out = new Map<string, SchemePhoto[]>();
  if (ids.length === 0) return out;
  const r = await tx.query<{
    scheme_id: string;
    id: string;
    caption: string | null;
    width: number;
    height: number;
  }>(
    `SELECT scheme_id, id, caption, width, height FROM catalogue.scheme_photo
      WHERE scheme_id = ANY($1::uuid[]) ORDER BY scheme_id, ord, sha256`,
    [ids],
  );
  for (const x of r.rows) {
    const list = out.get(x.scheme_id) ?? [];
    list.push({ id: x.id, caption: x.caption, w: x.width, h: x.height });
    out.set(x.scheme_id, list);
  }
  return out;
}

/** One photo's bytes (wide or thumb) when this firm has its scheme (RLS), else null. */
export async function schemePhotoBytes(
  tx: DealerTx,
  id: string,
  size: 'thumb' | 'full',
  today: string,
): Promise<Buffer | null> {
  const col = size === 'full' ? 'p.full_webp' : 'p.thumb_webp';
  const r = await tx.query<{ bytes: Buffer }>(
    `SELECT ${col} AS bytes FROM catalogue.scheme_photo p
       JOIN catalogue.scheme s ON s.id = p.scheme_id
      WHERE p.id = $1 AND s.valid_from <= $2::date
        AND EXISTS (SELECT 1 FROM dealer.scheme_progress g WHERE g.scheme_id = p.scheme_id)`,
    [id, today],
  );
  return r.rows[0]?.bytes ?? null;
}

const factsOf = (r: Row, slabs: SchemeSlabFacts[]): SchemeFacts => ({
  kind: r.kind,
  slabs,
  limit: { scope: r.limit_scope, qty: r.limit_qty, counts: r.limit_counts },
});

const progressFactsOf = (r: Row): SchemeProgressFacts => ({
  units: r.units,
  value: r.value,
  blocksDone: r.blocks_done,
  currentSlab: r.current_slab,
  nextGapUnits: r.next_gap_units,
  nextGapValue: r.next_gap_value,
  settled: r.settled,
});

const statusOf = (r: Row, today: string): 'active' | 'paused' | 'ended' =>
  r.valid_to < today ? 'ended' : r.status;

function cardOf(
  r: Row,
  slabs: SchemeSlabFacts[],
  today: string,
  photos: SchemePhoto[] = [],
): SchemeCard {
  const facts = factsOf(r, slabs);
  const status = statusOf(r, today);
  const goal = schemeGoal(facts, progressFactsOf(r));
  // A paused or ended scheme has no "next reward" to chase.
  const open = status === 'active';
  return {
    code: r.code,
    title: r.title,
    kind: r.kind,
    status,
    brand: r.brand,
    category: r.category,
    validFrom: r.valid_from,
    validTo: r.valid_to,
    daysLeft: status === 'ended' ? null : schemeDaysLeft(r.valid_to, today),
    headline: schemeHeadline(facts),
    photos,
    progress: {
      units: r.units,
      value: r.value,
      blocksDone: r.blocks_done,
      blocksWaitingChoice: r.blocks_waiting_choice,
      currentSlab: r.current_slab ?? 0,
      fraction: open ? goal.fraction : null,
      nextGapUnits: open ? goal.gapUnits : null,
      nextGapValue: open ? goal.gapValue : null,
      gapText: open ? goal.text : null,
      earnedAmount: r.earned_amount,
      onHoldAmount: r.on_hold_amount,
      adjustedAmount: r.adjusted_amount,
      rewardChoice: r.reward_choice,
      rewardText: rewardStatusText({
        rewardChoice: r.reward_choice,
        blocksDone: r.blocks_done,
        blocksWaitingChoice: r.blocks_waiting_choice,
        earnedAmount: r.earned_amount,
      }),
      settled: r.settled,
      updatedAt: r.updated_at.toISOString(),
    },
  };
}

/**
 * The firm's schemes for a tab. Active: not over, started; paused ones too (shown as paused),
 * schemes with a next reward first by closeness to it, then those with nothing left to add (top
 * slab reached, flat support) by the nearest end, then paused. Ended: the newest
 * ended first.
 */
export async function listSchemes(
  tx: DealerTx,
  today: string,
  tab: 'active' | 'ended',
): Promise<SchemeCard[]> {
  const r = await tx.query<Row>(
    `${SELECT_ROWS}
      WHERE s.valid_from <= $1::date AND ${tab === 'active' ? 's.valid_to >= $1::date' : 's.valid_to < $1::date'}`,
    [today],
  );
  const slabs = await slabsOf(
    tx,
    r.rows.map((x) => x.id),
  );
  const photos = await photosOf(
    tx,
    r.rows.map((x) => x.id),
  );
  const cards = r.rows.map((x) => cardOf(x, slabs.get(x.id) ?? [], today, photos.get(x.id)));
  if (tab === 'ended')
    return cards.sort((a, b) => b.validTo.localeCompare(a.validTo) || a.code.localeCompare(b.code));
  // Something still to chase first (closest to its next reward), then the ones at their top slab
  // or a flat support (nothing left to add), then paused: Home shows the first three, so a scheme
  // at its top must not push out one ending today with a gap (test 07-12-2026).
  const chase = (c: SchemeCard) =>
    (c.progress.nextGapUnits ?? 0) > 0 || (c.progress.nextGapValue ?? 0) > 0;
  const rank = (c: SchemeCard) => (c.status !== 'active' ? 2 : chase(c) ? 0 : 1);
  return cards.sort(
    (a, b) =>
      rank(a) - rank(b) ||
      (rank(a) === 0 ? (b.progress.fraction ?? -1) - (a.progress.fraction ?? -1) : 0) ||
      a.validTo.localeCompare(b.validTo) ||
      a.code.localeCompare(b.code),
  );
}

/** One scheme with its ledger and a page of its items; null when this firm has no such scheme. */
export async function schemeDetail(
  tx: DealerTx,
  code: string,
  today: string,
  page: { page: number; pageSize: number },
): Promise<SchemeDetail | null> {
  const r = await tx.query<Row>(`${SELECT_ROWS} WHERE s.code = $1 AND s.valid_from <= $2::date`, [
    code,
    today,
  ]);
  const row = r.rows[0];
  if (row === undefined) return null;
  const slabFacts = (await slabsOf(tx, [row.id])).get(row.id) ?? [];
  const card = cardOf(row, slabFacts, today, (await photosOf(tx, [row.id])).get(row.id));
  const slabs: SchemeSlabView[] = slabFacts.map((s, i) => ({
    label: slabLabel(row.kind, s),
    reward: slabReward(row.kind, s),
    fromUnits: s.fromQty,
    toUnits: s.toQty,
    fromValue: s.fromValue,
    supportPerUnit: s.supportPerUnit,
    blockSize: s.blockSize,
    freeUnits: s.freeQty,
    freeItemName: s.freeItemName,
    rewardText: s.rewardText,
    reached: row.kind !== 'buy_x_get_y' && (row.current_slab ?? 0) >= i + 1,
  }));
  const lines = await tx.query<{
    line_date: string;
    doc: string;
    units: number;
    effect: SchemeLedgerLine['effect'];
    amount: number | null;
  }>(
    `SELECT to_char(line_date, 'YYYY-MM-DD') AS line_date, doc, units, effect,
            amount::float8 AS amount
       FROM dealer.scheme_line WHERE progress_id = $1 ORDER BY line_date DESC, ord`,
    [row.progress_id],
  );
  const total = await tx.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM catalogue.scheme_item si
       JOIN catalogue.item i ON i.code = si.item_code WHERE si.scheme_id = $1`,
    [row.id],
  );
  const items = await tx.query<{
    id: string;
    code: string;
    name: string;
    brand: string;
    model: string | null;
    photo_id: string | null;
    photo_good: boolean | null;
  }>(
    `SELECT i.id, i.code, i.name, b.name AS brand, i.model,
            (SELECT p.id FROM catalogue.photo p WHERE p.item_id = i.id ORDER BY p.ord LIMIT 1) AS photo_id,
            (SELECT p.good FROM catalogue.photo p WHERE p.item_id = i.id ORDER BY p.ord LIMIT 1) AS photo_good
       FROM catalogue.scheme_item si
       JOIN catalogue.item i ON i.code = si.item_code
       JOIN catalogue.brand b ON b.id = i.brand_id
      WHERE si.scheme_id = $1 ORDER BY i.name, i.code LIMIT $2 OFFSET $3`,
    [row.id, page.pageSize, (page.page - 1) * page.pageSize],
  );
  return {
    ...card,
    terms: row.terms,
    // review 09-12 (web L3): a stored link from before the stricter feed rule is not shown
    letterUrl: row.letter_url !== null && letterUrlOk(row.letter_url) ? row.letter_url : null,
    limit: { scope: row.limit_scope, units: row.limit_qty, counts: row.limit_counts },
    slabs,
    lines: lines.rows.map((l): SchemeLedgerLine => ({
      date: l.line_date,
      doc: l.doc,
      units: l.units,
      effect: l.effect,
      effectLabel: SCHEME_EFFECT_LABEL[l.effect],
      amount: l.amount,
    })),
    items: {
      total: total.rows[0]?.n ?? 0,
      page: page.page,
      pageSize: page.pageSize,
      items: items.rows.map((i): SchemeItemView => ({
        productId: i.id,
        code: i.code,
        name: i.name,
        brand: i.brand,
        model: specValue(i.model),
        // the same photo rule as the catalogue's cards: a weak photo is marked
        photo:
          i.photo_id === null
            ? null
            : i.photo_good === false
              ? { id: i.photo_id, weak: true as const }
              : { id: i.photo_id },
      })),
    },
  };
}

/** Live schemes (active, started, not over) of the firm that name this catalogue item. */
export async function schemesForItem(
  tx: DealerTx,
  itemCode: string,
  today: string,
): Promise<SchemeChip[]> {
  const r = await tx.query<Row>(
    `${SELECT_ROWS}
      WHERE s.status = 'active' AND s.valid_from <= $1::date AND s.valid_to >= $1::date
        AND EXISTS (SELECT 1 FROM catalogue.scheme_item si
                     WHERE si.scheme_id = s.id AND si.item_code = $2)`,
    [today, itemCode],
  );
  const slabs = await slabsOf(
    tx,
    r.rows.map((x) => x.id),
  );
  const value = new Map<string, number>();
  return (
    r.rows
      .map((x) => {
        const facts = factsOf(x, slabs.get(x.id) ?? []);
        value.set(x.code, schemeRewardValue(facts));
        const goal = schemeGoal(facts, progressFactsOf(x));
        const headline = schemeHeadline(facts);
        return {
          code: x.code,
          title: x.title,
          kind: x.kind,
          headline,
          chipText: goal.title ?? headline,
          fraction: goal.fraction,
          daysLeft: schemeDaysLeft(x.valid_to, today),
        } satisfies SchemeChip;
      })
      // Biggest reward first (ruling 07-12-2026): the page shows two lines and "+N more schemes".
      .sort(
        (a, b) =>
          (value.get(b.code) ?? 0) - (value.get(a.code) ?? 0) ||
          (b.fraction ?? -1) - (a.fraction ?? -1) ||
          a.code.localeCompare(b.code),
      )
  );
}

// ---------------------------------------------------------------- cart hint

export interface CartLineIn {
  itemCode: string;
  units: number;
}

/** The session person's stored cart lines (units per item code). */
export async function storedCartLines(tx: DealerTx, personId: string): Promise<CartLineIn[]> {
  const r = await tx.query<{ item_code: string; units: number }>(
    `SELECT l.item_code, l.units FROM dealer.cart c
       JOIN dealer.cart_line l ON l.cart_id = c.id WHERE c.person_id = $1`,
    [personId],
  );
  return r.rows.map((x) => ({ itemCode: x.item_code, units: x.units }));
}

/**
 * Per live scheme the cart touches: the banner words with the cart counted on top of the progress.
 * The cart's value is units x the item's price now (catalogue items only: a code that is not in
 * the catalogue counts for nothing).
 */
export async function cartHints(
  tx: DealerTx,
  lines: readonly CartLineIn[],
  today: string,
): Promise<SchemeCartHint[]> {
  if (lines.length === 0) return [];
  const merged = new Map<string, number>();
  for (const l of lines) merged.set(l.itemCode, (merged.get(l.itemCode) ?? 0) + l.units);
  const priced = await tx.query<{ code: string; price: number }>(
    `SELECT code, nlc_incl_gst::float8 AS price FROM catalogue.item WHERE code = ANY($1::text[])`,
    [[...merged.keys()]],
  );
  const price = new Map(priced.rows.map((x) => [x.code, x.price]));
  const r = await tx.query<Row>(
    `${SELECT_ROWS}
      WHERE s.status = 'active' AND s.valid_from <= $1::date AND s.valid_to >= $1::date`,
    [today],
  );
  const named = await tx.query<{ scheme_id: string; item_code: string }>(
    `SELECT scheme_id, item_code FROM catalogue.scheme_item
      WHERE scheme_id = ANY($1::uuid[]) AND item_code = ANY($2::text[])`,
    [r.rows.map((x) => x.id), [...merged.keys()]],
  );
  const itemsOf = new Map<string, string[]>();
  for (const n of named.rows)
    itemsOf.set(n.scheme_id, [...(itemsOf.get(n.scheme_id) ?? []), n.item_code]);
  const slabs = await slabsOf(
    tx,
    r.rows.map((x) => x.id),
  );
  const out: SchemeCartHint[] = [];
  for (const x of r.rows) {
    let units = 0;
    let value = 0;
    for (const c of itemsOf.get(x.id) ?? []) {
      if (!price.has(c)) continue;
      const n = merged.get(c) ?? 0;
      units += n;
      value += n * (price.get(c) ?? 0);
    }
    if (units === 0) continue;
    const goal = schemeGoal(factsOf(x, slabs.get(x.id) ?? []), progressFactsOf(x), {
      units,
      value,
    });
    const text = goal.text ?? goal.earnsNow;
    if (text === null) continue;
    out.push({
      schemeCode: x.code,
      title: x.title,
      kind: x.kind,
      text,
      shortText: goal.title ?? text,
      note: goal.note,
      earnsNow: goal.earnsNow,
      fraction: goal.fraction,
      gapUnits: goal.gapUnits,
      gapValue: goal.gapValue,
      cartUnits: units,
    });
  }
  return out.sort((a, b) => a.schemeCode.localeCompare(b.schemeCode));
}

// ---------------------------------------------------------------- pop-ups

/**
 * The ONE pop-up to show now, or null. Rules (owner): a milestone (a block done, a slab reached)
 * once; "ending soon" (3 days or fewer, a gap to the next reward) at most once a day; the
 * new-scheme intro once per person per scheme. Priority "ends today", then milestone, then ending
 * soon (1-3 days), then intro (ruling 07-12-2026).
 * Only active schemes (not paused, not over, started). A milestone seen covers every lower one.
 */
export async function nextPopup(
  tx: DealerTx,
  personId: string,
  today: string,
): Promise<SchemePopup | null> {
  const r = await tx.query<Row>(
    `${SELECT_ROWS}
      WHERE s.status = 'active' AND s.valid_from <= $1::date AND s.valid_to >= $1::date`,
    [today],
  );
  if (r.rows.length === 0) return null;
  const seen = await tx.query<{ scheme_code: string; kind: string }>(
    'SELECT scheme_code, kind FROM dealer.scheme_seen WHERE person_id = $1',
    [personId],
  );
  const has = new Set(seen.rows.map((x) => `${x.scheme_code}\n${x.kind}`));
  const maxMilestone = new Map<string, number>();
  for (const x of seen.rows) {
    const m = /^m(\d+)$/.exec(x.kind);
    if (m !== null)
      maxMilestone.set(x.scheme_code, Math.max(maxMilestone.get(x.scheme_code) ?? 0, Number(m[1])));
  }
  const slabs = await slabsOf(
    tx,
    r.rows.map((x) => x.id),
  );
  const photos = await photosOf(
    tx,
    r.rows.map((x) => x.id),
  );
  const day = today.replaceAll('-', '');

  type Cand = { rank: number; order: string; popup: SchemePopup };
  const cands: Cand[] = [];
  for (const x of r.rows) {
    const facts = factsOf(x, slabs.get(x.id) ?? []);
    const goal = schemeGoal(facts, progressFactsOf(x));
    const daysLeft = schemeDaysLeft(x.valid_to, today);
    const m = schemeMilestone(x.kind, { blocksDone: x.blocks_done, currentSlab: x.current_slab });
    const reward = rewardStatusText({
      rewardChoice: x.reward_choice,
      blocksDone: x.blocks_done,
      blocksWaitingChoice: x.blocks_waiting_choice,
      earnedAmount: x.earned_amount,
    });
    const make = (kind: SchemePopup['kind'], seenKind: string): SchemePopup => ({
      id: schemePopupId(x.code, seenKind),
      kind,
      schemeCode: x.code,
      schemeTitle: x.title,
      ...popupWords(kind, {
        title: x.title,
        validTo: x.valid_to,
        daysLeft,
        gapText: goal.text,
        milestone: m,
        schemeKind: x.kind,
        reward,
      }),
      link: { page: 'scheme', code: x.code },
      photo: photos.get(x.id)?.[0] ?? null,
    });
    if (m > 0 && m > (maxMilestone.get(x.code) ?? 0))
      // newest progress first
      cands.push({
        rank: 0,
        order: String(1e15 - x.updated_at.getTime()).padStart(16, '0') + x.code,
        popup: make('milestone', `m${m}`),
      });
    const gap = (goal.gapUnits ?? 0) > 0 || (goal.gapValue ?? 0) > 0;
    if (daysLeft >= 0 && daysLeft <= SCHEME_ENDING_DAYS && gap && !has.has(`${x.code}\ne${day}`))
      cands.push({
        // "Scheme ends today" before any milestone (ruling 07-12-2026); 1-3 days left after them
        rank: daysLeft === 0 ? -1 : 1,
        order: `${daysLeft}\n${x.code}`,
        popup: make('ending_soon', `e${day}`),
      });
    if (!has.has(`${x.code}\nintro`))
      cands.push({ rank: 2, order: `${x.valid_from}\n${x.code}`, popup: make('intro', 'intro') });
  }
  cands.sort((a, b) => a.rank - b.rank || a.order.localeCompare(b.order));
  return cands[0]?.popup ?? null;
}

/**
 * True when the firm has this scheme (active/paused/ended, started), its progress is visible and
 * `seenKind` is one a pop-up could have had (review 09-12 L10): `intro`; `m<n>` for a milestone
 * already reached (n from 1 to the scheme's milestone now); `e<date>` for today or yesterday (IST;
 * a pop-up shown just before midnight). Anything else would only grow the table or mute a future
 * milestone, so it is refused like an unknown scheme.
 */
export async function schemeVisible(
  tx: DealerTx,
  code: string,
  today: string,
  seenKind: string,
): Promise<boolean> {
  const r = await tx.query<{
    kind: SchemeKind;
    blocks_done: number;
    current_slab: number | null;
    yesterday: string;
  }>(
    `SELECT s.kind, p.blocks_done, p.current_slab,
            to_char($2::date - 1, 'YYYYMMDD') AS yesterday
       FROM dealer.scheme_progress p JOIN catalogue.scheme s ON s.id = p.scheme_id
      WHERE s.code = $1 AND s.valid_from <= $2::date`,
    [code, today],
  );
  const x = r.rows[0];
  if (x === undefined) return false;
  if (seenKind === 'intro') return true;
  if (seenKind.startsWith('e'))
    return seenKind === `e${today.replaceAll('-', '')}` || seenKind === `e${x.yesterday}`;
  const n = /^m([0-9]{1,4})$/.exec(seenKind);
  if (n === null) return false;
  const reached = schemeMilestone(x.kind, {
    blocksDone: x.blocks_done,
    currentSlab: x.current_slab,
  });
  return Number(n[1]) >= 1 && Number(n[1]) <= reached;
}
