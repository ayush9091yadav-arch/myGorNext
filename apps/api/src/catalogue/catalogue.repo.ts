import {
  BACK_DAYS,
  BESTSELLER,
  CATALOGUE_PAGE,
  CATEGORY_NAMES,
  type CategoryCode,
  type CategoryTile,
  NEW_LAUNCH_DAYS,
  type ProductSort,
  SEARCH_MAX_TOKENS,
  SEARCH_VOCABULARY,
  type SearchTerm,
  expandSearch,
  nameMatches,
  normaliseSearchText,
  searchShowing,
  searchTokens,
  unitSearchRegex,
  stemToken,
  groupLabels,
} from '@mygronext/shared';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { DealerTx } from '../scope/dealer-db.service.js';
import { type OfferFilter, coverSql, offerFilterSql } from './offers.repo.js';

/*
 * Catalogue reads (decisions 104-110). catalogue.* is the same for every partner (no firm, no
 * RLS); it is read inside the request's DealerDb transaction so the per-firm rail (bought
 * before, under RLS) comes from the same snapshot. Nothing here selects, filters or sorts on
 * stock: the tables have no such column (decision 104). Money leaves Postgres as 2-decimal
 * text, dates as 'YYYY-MM-DD'. Every value is a bound parameter.
 */

/** One catalogue row as every card needs it; the price columns are dropped for non-price roles. */
export interface CardRow {
  id: string;
  name: string;
  brand: string;
  /** The brand's code (owner 08-12-2026: a brand login's scope check); never sent to a client. */
  brand_code?: string;
  model: string | null;
  photo_id: string | null;
  /** Ruling 433 (point 79): the photo passes the size and white-edge test (null: no photo). */
  photo_good?: boolean | null;
  /** Owner 28-11: a similar item's photo, only when the item has none of its own. */
  similar_photo_id?: string | null;
  nlc: string;
  nlc_from: string | null;
  is_new: boolean;
  /** Ruling 408. */
  is_bestseller: boolean;
  is_back: boolean;
  /** Ruling 424: the stored key specs, for the card's spec line (null: none read). */
  card_specs: unknown;
  /** Ruling 433 (review point 30): the item's category (its own, else its group's). */
  card_category?: CategoryCode | null;
}

export interface ProductRow extends CardRow {
  brand_slug: string;
  /** Ruling 415: the stored key specs (null: none read, or not synced since migration 054). */
  specs: unknown;
  part_no: string | null;
  warranty: string | null;
  category: CategoryCode;
  group_slug: string;
  group_name: string;
  photos: string[];
  /** Migration 089: the item's stored HP content (null: none). */
  hp: unknown;
}

/** The catalogue as-of time: the last good sync; 404 not_synced before the first one. */
export async function catalogueAsOf(tx: DealerTx): Promise<Date> {
  const r = await tx.query<{ synced_at: Date }>(
    'SELECT synced_at FROM catalogue.sync_state WHERE id',
  );
  const row = r.rows[0];
  if (row === undefined)
    throw new NotFoundException({ code: 'not_synced', message: 'Catalogue not synced yet' });
  return row.synced_at;
}

/** Categories in rail order (decision 106); OTHER is listed last. */
const CATEGORY_ORDER: readonly CategoryCode[] = ['IT', 'CE', 'SDA', 'OTHER'];

/** Card columns of `catalogue.item i` joined to `catalogue.brand b`; `today` = IST today. */
export const cardColumns = (today: string) => `
  i.id, i.name, b.name AS brand, b.code AS brand_code, i.model,
  (SELECT p.id FROM catalogue.photo p WHERE p.item_id = i.id ORDER BY p.ord LIMIT 1) AS photo_id,
  (SELECT p.good FROM catalogue.photo p WHERE p.item_id = i.id ORDER BY p.ord LIMIT 1) AS photo_good,
  -- owner 28-11 ("add similar product photos"): an item with no photo of its own borrows the good
  -- first photo of a similar item: the same type, the same brand first, the newest
  CASE WHEN NOT EXISTS (SELECT 1 FROM catalogue.photo p WHERE p.item_id = i.id) THEN
    (SELECT sp.id FROM catalogue.item s
       JOIN catalogue.photo sp ON sp.item_id = s.id AND sp.ord = 0 AND sp.good
      WHERE s.group_id = i.group_id AND s.id <> i.id
      ORDER BY (s.brand_id = i.brand_id) DESC, s.created_on DESC, s.id LIMIT 1)
  END AS similar_photo_id,
  i.nlc_incl_gst::text AS nlc, to_char(i.nlc_from, 'YYYY-MM-DD') AS nlc_from,
  i.created_on > ${today} - ${NEW_LAUNCH_DAYS} AS is_new, i.specs AS card_specs,
  COALESCE(i.category,
           (SELECT cg.category FROM catalogue.item_group cg WHERE cg.id = i.group_id)) AS card_category,
  ${bestsellerSql('i', today)} AS is_bestseller,
  EXISTS (SELECT 1 FROM catalogue.item_presence ip
           WHERE ip.code = i.code AND ip.back_at IS NOT NULL
             AND (ip.back_at AT TIME ZONE 'Asia/Kolkata')::date > ${today} - ${BACK_DAYS}) AS is_back`;

/**
 * Ruling 408: the item is a bestseller of a fresh run (the worker's SAP read on or after
 * `today` - BESTSELLER.staleDays, IST); an older run shows no bestseller at all.
 */
export const bestsellerSql = (alias: string, today: string) => `EXISTS (
    SELECT 1 FROM catalogue.bestseller bs
     WHERE bs.item_code = ${alias}.code
       AND (bs.computed_at AT TIME ZONE 'Asia/Kolkata')::date >= ${today} - ${BESTSELLER.staleDays})`;

/** Bound parameters numbered as they are used (Postgres refuses an unused untyped one). */
class Params {
  readonly values: unknown[] = [];
  add(value: unknown, type: string): string {
    this.values.push(value);
    return `$${this.values.length}::${type}`;
  }
}

/** A search query normalised as the stored search text (decision 108). */
export interface SearchTerms {
  tokens: string[];
  /** The tokens joined by single spaces (trigram similarity and the search-miss log). */
  text: string;
}

/**
 * Lower-cased, punctuation to spaces (exactly as the sync builds `item.search`, shared
 * `normaliseSearchText`), at most 6 tokens of at most 40 characters. Null when nothing
 * searchable is left.
 */
export function searchTerms(q: string | undefined): SearchTerms | null {
  if (q === undefined) return null;
  const tokens = searchTokens(q);
  return tokens.length === 0 ? null : { tokens, text: tokens.join(' ') };
}

/** ILIKE pattern of one token: `%`, `_` and the escape character itself match literally. */
export const containsPattern = (token: string): string =>
  `%${token.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

/** One query term as SQL: any pattern in the search text, or an item of one of the groups. */
interface TermMatch {
  patterns: string[];
  /** Ruling 436: a unit word ("7kg") as a Postgres regular expression on the search text. */
  regex?: string | null;
  groupIds: string[];
  /** Ruling 415: or an item whose stored specs say so ("gaming"). */
  spec?: 'gaming' | null;
}

/** Item groups and brands the whole query names (Ruling 395 (d)): ranked first. */
interface Intent {
  /** Every part must hold: an item of one of the groups or brands. */
  parts: { groupIds: string[]; brandIds: string[] }[];
}

/**
 * How a query is searched (Ruling 395). `exact` = the words as typed (the old behaviour, every
 * token a substring); otherwise each term also matches its stem and, for a dealer word, the
 * item groups it means.
 */
export interface SearchPlan {
  /** The (possibly corrected) tokens: exact model / part number hits. */
  tokens: string[];
  terms: TermMatch[];
  /** Trigram ranking text: a synonym's meaning in place of the word. */
  rankText: string;
  intent: Intent | null;
  /** "Showing results for ..." when a synonym widened the search, else null. */
  expandedTo: string | null;
  /** The expanded terms (the typo step corrects single words of terms that match nothing). */
  expanded: SearchTerm[] | null;
}

/** Ruling 421: groups shown side by side carry their tidied names (`groupLabels`). */
function labelled<T extends { name: string }>(rows: readonly T[]): T[] {
  const names = groupLabels(rows.map((g) => g.name));
  return rows.map((g, i) => ({ ...g, name: names[i] ?? g.name }));
}

interface Named {
  id: string;
  name: string;
}

/** Item group and brand names (small tables), once per request. */
export async function searchNames(tx: DealerTx): Promise<{ groups: Named[]; brands: Named[] }> {
  const g = await tx.query<Named>('SELECT id, name FROM catalogue.item_group ORDER BY code');
  const b = await tx.query<Named>('SELECT id, name FROM catalogue.brand ORDER BY code');
  return { groups: g.rows, brands: b.rows };
}

const idsNamed = (rows: Named[], phrases: readonly string[]) =>
  rows.filter((r) => phrases.some((ph) => nameMatches(r.name, ph))).map((r) => r.id);

/** Words compared without spaces, punctuation or plural endings. */
const sameWords = (s: string) => searchTokens(s).map(stemToken).join('');

/** The plan of a query's tokens (see SearchPlan). */
export function searchPlan(
  tokens: string[],
  names: { groups: Named[]; brands: Named[] },
  exact: boolean,
): SearchPlan {
  const text = tokens.join(' ');
  if (exact)
    return {
      tokens,
      // Ruling 436: a unit word ("7kg") is the same figure however SAP wrote it, even as typed.
      terms: tokens.map((t) => {
        const regex = unitSearchRegex(t);
        return regex === null
          ? { patterns: [containsPattern(t)], groupIds: [] }
          : { patterns: [], groupIds: [], regex };
      }),
      rankText: text,
      intent: null,
      expandedTo: null,
      expanded: null,
    };
  const expanded = expandSearch(tokens);
  const terms = expanded.map((t) => ({
    patterns: t.contains.map(containsPattern),
    groupIds: idsNamed(names.groups, t.means),
    spec: t.spec,
    regex: t.regex ?? null,
  }));
  // Intent: every term names a group or a brand ("hp laptop", "fridge"), or the whole query
  // does ("instant heaters", "dell commercial").
  const parts = expanded.map((t, k) => ({
    groupIds: [...new Set([...idsNamed(names.groups, [t.text]), ...(terms[k]?.groupIds ?? [])])],
    brandIds: idsNamed(names.brands, [t.text]),
  }));
  const whole = {
    groupIds: idsNamed(names.groups, [text]),
    brandIds: idsNamed(names.brands, [text]),
  };
  const named = (x: { groupIds: string[]; brandIds: string[] }) =>
    x.groupIds.length + x.brandIds.length > 0;
  // Ruling 438: each word naming a group or a brand counts ("hp i5": HP's items first), so a
  // brand + category item ranks over a category-only one, over a text-only one.
  const namedParts = parts.filter(named);
  const intent =
    namedParts.length > 0 && (namedParts.length === parts.length || !named(whole))
      ? { parts: namedParts }
      : named(whole)
        ? { parts: [whole] }
        : null;
  const showing = searchShowing(expanded);
  return {
    tokens,
    terms,
    rankText: expanded.map((t) => t.means[0] ?? t.text).join(' '),
    intent,
    expandedTo:
      // No line when the label is only the typed words again ("A.C." = AC, "washing
      // machines" = washing machine).
      expanded.some((t) => t.label !== null) && sameWords(showing) !== sameWords(text)
        ? showing
        : null,
    expanded,
  };
}

/** The search part of the WHERE clause: every term matches. */
function termsSql(plan: SearchPlan | null, p: Params): string {
  if (plan === null) return '';
  return plan.terms
    .map((t) => {
      const alt = [
        ...t.patterns.map((pt) => `i.search ILIKE ${p.add(pt, 'text')}`),
        ...(t.regex ? [`i.search ~ ${p.add(t.regex, 'text')}`] : []),
        ...(t.groupIds.length === 0 ? [] : [`i.group_id = ANY(${p.add(t.groupIds, 'uuid[]')})`]),
        // Ruling 415: the sync's own reading of the name (own graphics or a gaming series).
        ...(t.spec === 'gaming' ? [`(i.specs ->> 'gaming') = 'true'`] : []),
      ];
      return `AND (${alt.length === 0 ? 'false' : alt.join(' OR ')})`;
    })
    .join(' ');
}

/**
 * Ruling 438: how many of the query's group / brand words an item is (0 when none): "hp laptop"
 * gives an HP laptop 2, another laptop or HP item 1.
 */
function intentSql(intent: Intent | null, p: Params): string {
  if (intent === null) return '0';
  const parts = intent.parts.map((x) => {
    const alt = [
      ...(x.groupIds.length === 0 ? [] : [`i.group_id = ANY(${p.add(x.groupIds, 'uuid[]')})`]),
      ...(x.brandIds.length === 0 ? [] : [`i.brand_id = ANY(${p.add(x.brandIds, 'uuid[]')})`]),
    ];
    return `(CASE WHEN ${alt.join(' OR ')} THEN 1 ELSE 0 END)`;
  });
  return `(${parts.join(' + ')})`;
}

/** Whether each term alone matches any item (the typo and the relaxed steps). */
async function termsAlive(tx: DealerTx, plan: SearchPlan): Promise<boolean[]> {
  const p = new Params();
  const live = await tx.query<{ alive: boolean[] }>(
    `SELECT ARRAY[${plan.terms
      .map((t) => {
        const one = termsSql({ ...plan, terms: [t] }, p).replace(/^AND /, '');
        return `EXISTS (SELECT 1 FROM catalogue.item i WHERE ${one})`;
      })
      .join(', ')}]::boolean[] AS alive`,
    p.values,
  );
  return live.rows[0]?.alive ?? [];
}

/**
 * Ruling 438: when a search of several words finds nothing (even corrected), the words that
 * still find something, as "Showing results for": first only the words naming a category
 * ("bosch dishwasher" -> "dishwasher" when Bosch has none), else only the words that match
 * anything at all ("hp printer" -> "hp" when there is no printer). Null when no fewer words help.
 */
export async function relaxedTokens(
  tx: DealerTx,
  plan: SearchPlan,
  names: { groups: Named[]; brands: Named[] },
): Promise<string[] | null> {
  const expanded = plan.expanded;
  if (expanded === null || expanded.length < 2) return null;
  const alive = await termsAlive(tx, plan);
  const category = expanded.map(
    (t, k) =>
      (plan.terms[k]?.groupIds.length ?? 0) > 0 || idsNamed(names.groups, [t.text]).length > 0,
  );
  // a word that may stand alone: a category, a brand, or a word of 4+ characters with a letter
  // (never a bare figure or a fragment: "ZQX-9 nothing" is not a search for "9")
  const standsAlone = expanded.map(
    (t, k) =>
      category[k] === true ||
      idsNamed(names.brands, [t.text]).length > 0 ||
      (t.text.length >= 4 && /\p{L}/u.test(t.text)),
  );
  const keep = (pick: (k: number) => boolean) => {
    const kept = expanded.filter((_, k) => pick(k));
    return kept.length > 0 && kept.length < expanded.length ? kept : null;
  };
  const kept =
    keep((k) => category[k] === true && alive[k] !== false) ??
    keep((k) => alive[k] === true && standsAlone[k] === true);
  return kept === null ? null : kept.flatMap((t) => t.text.split(' ')).slice(0, SEARCH_MAX_TOKENS);
}

/** A corrected word is at least this similar (pg_trgm similarity) to the typed one. */
export const TYPO_SIMILARITY = 0.4;

/**
 * Ruling 395 (c): when a search finds nothing, each single word (4+ letters, no digit) of a
 * term that matches no item at all is replaced by the most similar word (trigram similarity at
 * least TYPO_SIMILARITY) among the item group and brand names, the synonym words and the words
 * of the items' search text (found through the trigram index, `<%`). Null when nothing could
 * be corrected.
 */
export async function correctedTokens(
  tx: DealerTx,
  plan: SearchPlan,
  names: { groups: Named[]; brands: Named[] },
): Promise<string[] | null> {
  const expanded = plan.expanded;
  if (expanded === null) return null;
  const alive = await termsAlive(tx, plan);
  const vocab = [
    ...new Set([
      ...SEARCH_VOCABULARY,
      ...[...names.groups, ...names.brands].flatMap((n) =>
        normaliseSearchText(n.name)
          .split(' ')
          .filter((w) => w.length >= 3 && !/\p{N}/u.test(w)),
      ),
    ]),
  ];
  await tx.query(`SELECT set_config('pg_trgm.word_similarity_threshold', $1, true)`, [
    String(TYPO_SIMILARITY),
  ]);
  let changed = false;
  const out: string[] = [];
  for (const [k, term] of expanded.entries()) {
    const word = term.text;
    if (alive[k] !== false || word.includes(' ') || word.length < 4 || /\p{N}/u.test(word)) {
      out.push(word);
      continue;
    }
    const best = await tx.query<{ w: string }>(
      `WITH cand AS (
         SELECT w, 0 AS src FROM unnest($2::text[]) w
         UNION ALL
         SELECT DISTINCT w, 1 AS src
           FROM catalogue.item i, regexp_split_to_table(i.search, ' ') w
          WHERE $1::text OPERATOR(catalogue.<%) i.search
       )
       SELECT w FROM cand
        WHERE length(w) >= 3 AND w !~ '[0-9]' AND w <> $1::text
          AND catalogue.similarity($1::text, w) >= $3::real
        ORDER BY catalogue.similarity($1::text, w) DESC, src, w
        LIMIT 1`,
      [word, vocab, TYPO_SIMILARITY],
    );
    const w = best.rows[0]?.w;
    if (w === undefined) out.push(word);
    else {
      out.push(w);
      changed = true;
    }
  }
  return changed ? out.flatMap((t) => t.split(' ')).slice(0, SEARCH_MAX_TOKENS) : null;
}

/** A model or part number normalised like the search tokens (lower case, punctuation = space). */
const norm = (col: string) =>
  `btrim(regexp_replace(lower(coalesce(${col}, '')), '[^[:alnum:]]+', ' ', 'g'))`;

/**
 * Keyset sort keys, all ascending (descending orders are negated), then `i.id`. Relevance with
 * a query (decision 108, Ruling 395): an exact model / part number hit, then an item of the
 * group or brand the whole query names, then trigram similarity, then newest. Relevance without a query is newest. Price-on-request items (NLC 0) sort after
 * priced ones. Ruling 413: `bestseller` puts Ruling 408's bestsellers of a fresh run first, by
 * their rank in their item group (never a quantity), then newest; `offers` puts the products a
 * live brand offer covers first (none while the offers feed is stale, decision 123), then newest.
 * Every expression reads `i` only (the cursor's keys are computed from `catalogue.item i` alone).
 * Nothing sorts on stock.
 */
function sortKeys(
  sort: ProductSort,
  search: { tokens: string; text: string; rank: string; intent: string } | null,
  ctx: { today: () => string; offersLive: boolean },
): [string, string, string, string] {
  const newest = `-(i.created_on - DATE '2000-01-01')::numeric`;
  switch (sort) {
    case 'bestseller': {
      const today = ctx.today();
      return [
        `(CASE WHEN ${bestsellerSql('i', today)} THEN 0 ELSE 1 END)::numeric`,
        `COALESCE((SELECT min(bs.group_rank) FROM catalogue.bestseller bs
                    WHERE bs.item_code = i.code
                      AND (bs.computed_at AT TIME ZONE 'Asia/Kolkata')::date
                          >= ${today} - ${BESTSELLER.staleDays}), 0)::numeric`,
        newest,
        `''::text`,
      ];
    }
    case 'offers':
      if (!ctx.offersLive) return ['0::numeric', '0::numeric', newest, `''::text`];
      return [
        `(CASE WHEN i.id IN (SELECT c.item_id FROM (${coverSql(ctx.today())}) c)
               THEN 0 ELSE 1 END)::numeric`,
        '0::numeric',
        newest,
        `''::text`,
      ];
    case 'relevance':
      if (search === null) return ['0::numeric', '0::numeric', newest, `''::text`];
      return [
        // Ruling 438: an exact model outweighs every group / brand word (at most 6)
        `-(10 * (CASE WHEN ${norm('i.model')} = ANY(${search.tokens})
                  OR ${norm('i.part_no')} = ANY(${search.tokens})
                  OR ${norm('i.model')} = ${search.text}
                  OR ${norm('i.part_no')} = ${search.text} THEN 1 ELSE 0 END)
            + ${search.intent})::numeric`,
        `-round(catalogue.word_similarity(${search.rank}, i.search)::numeric, 6)`,
        newest,
        `''::text`,
      ];
    case 'newest':
      return ['0::numeric', '0::numeric', newest, `''::text`];
    case 'name':
      return ['0::numeric', '0::numeric', '0::numeric', 'lower(i.name)'];
    case 'price_asc':
      return ['(i.nlc_incl_gst = 0)::int::numeric', 'i.nlc_incl_gst', '0::numeric', `''::text`];
    case 'price_desc':
      return ['(i.nlc_incl_gst = 0)::int::numeric', '-i.nlc_incl_gst', '0::numeric', `''::text`];
  }
}

export interface ProductsFilter {
  /** The search (Ruling 395), null without a query. */
  plan: SearchPlan | null;
  category?: CategoryCode | undefined;
  /** Item group slugs; any of them matches (Ruling 342). */
  groups?: readonly string[] | undefined;
  /** Brand slugs; any of them matches (Ruling 342). */
  brands?: readonly string[] | undefined;
  /** GST-inclusive NLC range in whole rupees; price-on-request items are left out (Ruling 342). */
  price?: { min?: number | undefined; max?: number | undefined } | undefined;
  /** New launches only (decision 109). */
  newOnly?: boolean | undefined;
  /** Bestsellers only (Ruling 408). */
  bestOnly?: boolean | undefined;
  sort: ProductSort;
  /** The id of the previous page's last item (the decoded cursor). */
  after?: string | undefined;
  /** By one brand offer, or only products with a bundle / an offer (plan 7). */
  offers?: OfferFilter | undefined;
  /**
   * Owner 08-12-2026: a brand login's brand codes. Unlike `brands` it is part of every query and
   * every facet (never left out), so nothing of another brand is counted or listed. null: none.
   */
  scope?: readonly string[] | null | undefined;
}

export interface ProductsPage {
  rows: CardRow[];
  /** Id of the page's last item when another page follows. */
  lastId: string | null;
  total: number;
  brands: { slug: string; name: string; count: number }[];
  categories: { code: CategoryCode; count: number }[];
  groups: { slug: string; name: string; count: number }[];
}

/** The filter part a facet leaves out, so it counts what picking one of its values would give. */
type Facet = 'brand' | 'group' | 'category' | null;

/**
 * One page of products. Every search term must match (Ruling 395: the word or its stem occurs
 * in `item.search`, ILIKE served by the trigram GIN index, or the item is in a group the dealer
 * word means). Each facet counts the current filter without its own part (Ruling
 * 342): brands without the brand filter, groups without the group filter, categories without
 * the category and group filters. Keyset paging: the cursor names the previous page's last
 * item, whose sort keys are computed here with the same expressions (so the cursor carries no
 * price, name or score); a cursor item no longer in the catalogue is 400 bad_cursor. No part of
 * any filter, facet or order reads stock (decision 104): the tables have no such column.
 */
export async function productsPage(
  tx: DealerTx,
  f: ProductsFilter,
  today: string,
): Promise<ProductsPage> {
  const brands = f.brands ?? [];
  const groups = f.groups ?? [];
  const filter = (p: Params, omit: Facet) => {
    const o = f.offers;
    const offers =
      o === undefined || (o.offer === undefined && o.has === undefined)
        ? ''
        : offerFilterSql(
            o,
            () => p.add(today, 'date'),
            (v, t) => p.add(v, t),
          );
    const min = f.price?.min;
    const max = f.price?.max;
    const priced = min !== undefined || max !== undefined;
    return `
      FROM catalogue.item i
      JOIN catalogue.brand b ON b.id = i.brand_id
      JOIN catalogue.item_group g ON g.id = i.group_id
     WHERE true
       ${f.scope === undefined || f.scope === null ? '' : `AND b.code = ANY(${p.add([...f.scope], 'text[]')})`}
       ${f.category === undefined || omit === 'category' ? '' : `AND COALESCE(i.category, g.category) = ${p.add(f.category, 'text')}`}
       ${groups.length === 0 || omit === 'group' || omit === 'category' ? '' : `AND g.slug = ANY(${p.add(groups, 'text[]')})`}
       ${brands.length === 0 || omit === 'brand' ? '' : `AND b.slug = ANY(${p.add(brands, 'text[]')})`}
       ${priced ? 'AND i.nlc_incl_gst > 0' : ''}
       ${min === undefined ? '' : `AND i.nlc_incl_gst >= ${p.add(min, 'numeric')}`}
       ${max === undefined ? '' : `AND i.nlc_incl_gst <= ${p.add(max, 'numeric')}`}
       ${f.newOnly ? `AND i.created_on > ${p.add(today, 'date')} - ${NEW_LAUNCH_DAYS}` : ''}
       ${f.bestOnly ? `AND ${bestsellerSql('i', p.add(today, 'date'))}` : ''}
       ${termsSql(f.plan, p)}
       ${offers}`;
  };

  if (f.after !== undefined) {
    const c = await tx.query('SELECT 1 FROM catalogue.item WHERE id = $1', [f.after]);
    if (c.rowCount === 0)
      throw new BadRequestException({ code: 'bad_cursor', message: 'Invalid page cursor' });
  }

  const p = new Params();
  const from = filter(p, null);
  // Only relevance ranks by the query; another sort must not bind (unused, untyped) parameters.
  const search =
    f.plan === null || f.sort !== 'relevance'
      ? null
      : {
          tokens: p.add(f.plan.tokens, 'text[]'),
          text: p.add(f.plan.tokens.join(' '), 'text'),
          rank: p.add(f.plan.rankText, 'text'),
          intent: intentSql(f.plan.intent, p),
        };
  // Bound once, only for the sorts that read today (an unused parameter would be refused).
  let todayParam: string | undefined;
  const [k1, k2, k3, k4] = sortKeys(f.sort, search, {
    today: () => (todayParam ??= p.add(today, 'date')),
    offersLive: f.offers?.live === true,
  });
  const keys = `${k1}, ${k2}, ${k3}, ${k4} COLLATE "C", i.id`;
  const after =
    f.after === undefined
      ? ''
      : `AND (${keys}) > (SELECT ${keys} FROM catalogue.item i
                           WHERE i.id = ${p.add(f.after, 'uuid')})`;
  const items = await tx.query<CardRow>(
    `SELECT ${cardColumns(p.add(today, 'date'))}
       ${from} ${after}
      ORDER BY ${keys}
      LIMIT ${p.add(CATALOGUE_PAGE + 1, 'int')}`,
    p.values,
  );

  const qb = new Params();
  const brandCounts = await tx.query<{ slug: string; name: string; count: number }>(
    `SELECT b.slug, b.name, count(*)::int AS count
       ${filter(qb, 'brand')}
      GROUP BY b.slug, b.name
      ORDER BY count(*) DESC, b.name, b.slug`,
    qb.values,
  );
  const qg = new Params();
  const groupCounts = await tx.query<{ slug: string; name: string; count: number }>(
    `SELECT g.slug, g.name, count(*)::int AS count
       ${filter(qg, 'group')}
      GROUP BY g.slug, g.name
      ORDER BY count(*) DESC, g.name, g.slug`,
    qg.values,
  );
  const qc = new Params();
  const categoryCounts = await tx.query<{ code: CategoryCode; count: number }>(
    `SELECT COALESCE(i.category, g.category) AS code, count(*)::int AS count
       ${filter(qc, 'category')}
      GROUP BY 1`,
    qc.values,
  );
  const rows = items.rows.slice(0, CATALOGUE_PAGE);
  const counted =
    brands.length === 0
      ? brandCounts.rows
      : brandCounts.rows.filter((b) => brands.includes(b.slug));
  return {
    rows,
    lastId: items.rows.length > CATALOGUE_PAGE ? (rows.at(-1)?.id ?? null) : null,
    total: counted.reduce((n, b) => n + b.count, 0),
    brands: brandCounts.rows,
    groups: labelled(groupCounts.rows),
    categories: CATEGORY_ORDER.flatMap((code) => {
      const c = categoryCounts.rows.find((r) => r.code === code);
      return c ? [{ code, count: c.count }] : [];
    }),
  };
}

export async function product(tx: DealerTx, id: string, today: string): Promise<ProductRow> {
  const r = await tx.query<ProductRow>(
    `SELECT ${cardColumns('$1::date')}, i.part_no, i.warranty, i.specs, i.hp, b.slug AS brand_slug,
            COALESCE(i.category, g.category) AS category,
            g.slug AS group_slug, g.name AS group_name,
            ARRAY(SELECT p.id::text FROM catalogue.photo p WHERE p.item_id = i.id ORDER BY p.ord)
              AS photos
       FROM catalogue.item i
       JOIN catalogue.brand b ON b.id = i.brand_id
       JOIN catalogue.item_group g ON g.id = i.group_id
      WHERE i.id = $2`,
    [today, id],
  );
  const row = r.rows[0];
  if (row === undefined)
    throw new NotFoundException({ code: 'not_found', message: 'Product not found' });
  return row;
}

/**
 * HP companions ("Goes well with"): the cards of the companion item codes HP names that are in
 * our catalogue now (the same rows every card reads; an item we do not list is left out), in the
 * order asked for, never the product itself.
 */
export async function companionCards(
  tx: DealerTx,
  codes: readonly string[],
  selfId: string,
  today: string,
): Promise<CardRow[]> {
  if (codes.length === 0) return [];
  const r = await tx.query<CardRow & { code: string }>(
    `SELECT ${cardColumns('$1::date')}, i.code
       FROM catalogue.item i
       JOIN catalogue.brand b ON b.id = i.brand_id
      WHERE i.code = ANY($2::text[]) AND i.id <> $3`,
    [today, [...codes], selfId],
  );
  const byCode = new Map(r.rows.map(({ code, ...row }) => [code, row as CardRow]));
  return codes.flatMap((code) => {
    const row = byCode.get(code);
    return row === undefined ? [] : [row];
  });
}

/**
 * Shop by category (decision 106): every item group with items, under its category, with a
 * count and a photo (Ruling 373; null when none). Ruling 281: the category is each item's own, so
 * a group whose items span categories shows under each. Ruling 433 (points 77, 79): the photo is a
 * good one only (never a weak photo), of the group's newest item with a good photo of one brand;
 * the brand moves on one place a day through the group's brands with a good photo, A to Z, so no
 * brand owns a tile. `today` (IST, YYYY-MM-DD) picks the day.
 */
export async function categoryTiles(tx: DealerTx, today: string): Promise<CategoryTile[]> {
  const r = await tx.query<{
    category: CategoryCode;
    slug: string;
    name: string;
    count: number;
    photo_id: string | null;
  }>(
    `WITH tiles AS (
       SELECT c.category, g.id, g.slug, g.name, count(*)::int AS count
         FROM catalogue.item_group g
         JOIN catalogue.item i ON i.group_id = g.id
        CROSS JOIN LATERAL (SELECT COALESCE(i.category, g.category) AS category) c
        GROUP BY g.id, c.category
     ), shown AS (
       -- the group's items with a good first photo, and each item's brand
       SELECT t.id AS group_id, t.category, n.id AS item_id, n.created_on, b.name AS brand,
              p.id AS photo_id
         FROM tiles t
         JOIN catalogue.item n ON n.group_id = t.id
         JOIN catalogue.item_group ng ON ng.id = n.group_id
         JOIN catalogue.brand b ON b.id = n.brand_id
         JOIN catalogue.photo p ON p.item_id = n.id AND p.ord = 0 AND p.good
        WHERE COALESCE(n.category, ng.category) = t.category
     ), brands AS (
       SELECT group_id, category, brand,
              row_number() OVER (PARTITION BY group_id, category ORDER BY brand) - 1 AS k,
              count(*) OVER (PARTITION BY group_id, category) AS n
         FROM (SELECT DISTINCT group_id, category, brand FROM shown) d
     )
     SELECT t.category, t.slug, t.name, t.count,
            (SELECT s.photo_id FROM shown s
               JOIN brands bb ON bb.group_id = s.group_id AND bb.category = s.category
                             AND bb.brand = s.brand
              WHERE s.group_id = t.id AND s.category = t.category
                AND bb.k = ($1::date - DATE '1970-01-01') % bb.n
              ORDER BY s.created_on DESC, s.item_id LIMIT 1) AS photo_id
       FROM tiles t
      ORDER BY t.name, t.slug`,
    [today],
  );
  return CATEGORY_ORDER.map((code) => ({
    code,
    name: CATEGORY_NAMES[code],
    groups: labelled(r.rows.filter((g) => g.category === code)).map((g) => ({
      slug: g.slug,
      name: g.name,
      count: g.count,
      photo: g.photo_id === null ? null : { id: g.photo_id },
    })),
  })).filter((c) => c.groups.length > 0);
}

/** New launches (decision 109): created in the last NEW_LAUNCH_DAYS days, newest first, 20. */
export async function newLaunches(tx: DealerTx, today: string): Promise<CardRow[]> {
  const r = await tx.query<CardRow>(
    `SELECT ${cardColumns('$1::date')}
       FROM catalogue.item i JOIN catalogue.brand b ON b.id = i.brand_id
      WHERE i.created_on > $1::date - ${NEW_LAUNCH_DAYS}
      ORDER BY i.created_on DESC, i.id
      LIMIT 20`,
    [today],
  );
  return r.rows;
}

/** Review P1 point 25: a Bought before row with the firm's last invoice of the item. */
export interface BoughtRow extends CardRow {
  last_on: string;
  /** Units on the firm's invoices of that day (null: their lines are not synced). */
  last_units: string | null;
}

/**
 * Bought before (decision 109): the session firm's invoiced items still in the catalogue,
 * newest purchase first, 20. dealer.bought_item is read under RLS (DealerDb) AND filtered on
 * the session firm. Review P1 point 25: with the last invoice date (bought_item.last_on) and the
 * units on the firm's live invoices (IN, not cancelled) of that day, from the synced invoice
 * lines (dealer.document_line, RLS and the firm filter again); never estimated.
 */
export async function boughtBefore(
  tx: DealerTx,
  firmId: string,
  today: string,
): Promise<BoughtRow[]> {
  const r = await tx.query<BoughtRow>(
    `SELECT ${cardColumns('$1::date')}, bi.last_on::text AS last_on,
            (SELECT sum(dl.units)::text
               FROM dealer.document d
               JOIN dealer.document_line dl ON dl.document_id = d.id AND dl.firm_id = d.firm_id
              WHERE d.firm_id = $2 AND d.code = 'IN' AND NOT d.cancelled
                AND d.doc_date = bi.last_on AND dl.item_code = bi.item_code) AS last_units
       FROM dealer.bought_item bi
       JOIN catalogue.item i ON i.code = bi.item_code
       JOIN catalogue.brand b ON b.id = i.brand_id
      WHERE bi.firm_id = $2
      ORDER BY bi.last_on DESC, i.id
      LIMIT 20`,
    [today, firmId],
  );
  return r.rows;
}

/**
 * Review P1 point 39: the GST rate on the firm's latest live invoice line of each item (by
 * catalogue item id), the rate SAP billed. Read under RLS AND filtered on the session firm; an
 * item the firm was never invoiced for (or only at 0%) is left out.
 */
export async function itemGstRates(
  tx: DealerTx,
  firmId: string,
  ids: readonly string[],
): Promise<Map<string, number>> {
  if (ids.length === 0) return new Map();
  const r = await tx.query<{ id: string; gst_pct: string }>(
    `SELECT i.id,
            (SELECT dl.gst_pct::text
               FROM dealer.document d
               JOIN dealer.document_line dl ON dl.document_id = d.id AND dl.firm_id = d.firm_id
              WHERE d.firm_id = $2 AND d.code = 'IN' AND NOT d.cancelled
                AND dl.item_code = i.code AND dl.gst_pct > 0
              ORDER BY d.doc_date DESC, d.doc_entry DESC, dl.line_no
              LIMIT 1) AS gst_pct
       FROM catalogue.item i
      WHERE i.id = ANY($1::uuid[])`,
    [ids, firmId],
  );
  return new Map(
    r.rows.filter((x) => x.gst_pct !== null).map((x) => [x.id, Number(x.gst_pct)] as const),
  );
}

/** The stored WebP bytes of one photo, or null (`trim`: the thumbnail trimmed to the product). */
export async function photoBytes(
  tx: DealerTx,
  id: string,
  size: 'thumb' | 'full',
  trim = false,
  /** Owner 08-12-2026: a brand login's brand codes; another brand's photo is null. */
  scope: readonly string[] | null = null,
): Promise<{ bytes: Buffer; settled: boolean } | null> {
  // Ruling 433 (point 78): the card picture trimmed to the product, else the thumbnail as it is
  const col =
    size === 'full' ? 'full_webp' : trim ? 'COALESCE(trim_thumb_webp, thumb_webp)' : 'thumb_webp';
  // Ruling 455: a photo's bytes never change under its id, except the trimmed card picture of a
  // photo not measured yet (white_edge NULL), which the worker may still add: not settled.
  const r = await tx.query<{ bytes: Buffer; settled: boolean }>(
    `SELECT ${col} AS bytes, (white_edge IS NOT NULL) AS settled FROM catalogue.photo ph
      WHERE ph.id = $1
        AND ($2::text[] IS NULL OR EXISTS (
              SELECT 1 FROM catalogue.item i JOIN catalogue.brand b ON b.id = i.brand_id
               WHERE i.id = ph.item_id AND b.code = ANY($2::text[])))`,
    [id, scope === null ? null : [...scope]],
  );
  const row = r.rows[0];
  if (!row) return null;
  return { bytes: row.bytes, settled: !trim || size === 'full' || row.settled };
}

/** A similar-products candidate: a card plus what ranks it (never sent as such). */
export interface SimilarRow extends CardRow {
  specs: unknown;
  group_name: string;
}

/** At most this many items of one group are ranked for "Similar products" (Ruling 415). */
export const SIMILAR_POOL = 3000;

/**
 * The other items of the product's item group (Ruling 415: same group always), with their specs
 * and NLC for ranking only. Empty when the product is not in the catalogue.
 */
export async function similarPool(tx: DealerTx, id: string, today: string): Promise<SimilarRow[]> {
  const r = await tx.query<SimilarRow>(
    `SELECT ${cardColumns('$1::date')}, i.specs, g.name AS group_name
       FROM catalogue.item a
       JOIN catalogue.item i ON i.group_id = a.group_id
       JOIN catalogue.brand b ON b.id = i.brand_id
       JOIN catalogue.item_group g ON g.id = i.group_id
      WHERE a.id = $2
      ORDER BY i.id
      LIMIT ${SIMILAR_POOL}`,
    [today, id],
  );
  return r.rows;
}
