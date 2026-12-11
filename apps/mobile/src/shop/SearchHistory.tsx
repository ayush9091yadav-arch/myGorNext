import { Fragment, useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { Pressable } from '../ui/Press';
import { useStatusColumn, useStatusCorner } from '../ui/useLayout';
import {
  INVALIDATES,
  SEARCHES_PATH,
  boldRest,
  emptyPanel,
  popularStores,
  suggestWords,
  topGroups,
  type ListQuery,
  SearchHistoryResponse,
  matchStore,
  rememberSearch,
  storeLabel,
  storesOf,
  type BrandStoreHit,
  type ProductCard,
  SUGGEST_PRODUCTS,
  suggestProductsPath,
  ProductsResponse,
  CatalogueHome,
  byLastBought,
  typedGroups,
  typedParts,
  modelText,
  type BrandStoreLink,
  type SearchHistory,
} from '@mygronext/shared';
import { Photo, PhotoOnWhite, priceView, productGlyph } from './ui';
import { apiPost, request } from '../api/client';
import { Icon } from '../account/icons';
import { useAccountQuery } from '../account/useAccountQuery';
import { brandSearchPanelNow, isBrandView } from '../brand/brandView';
import { queryCache } from '../offline/cache';
import { useOfflineStatus } from '../offline/useOffline';
import { fontFamily, t, TARGET } from '../theme';
import { pressedFx } from '../ui/ds';

/**
 * Ruling 439: the panel fills the full-screen search (SearchScreen), under its bar.
 *
 * Ruling 406: the search history under the search band. While the field is focused and empty:
 * "Your recent searches" (the person's own, newest first; each removable, or all at once) and
 * "Trending" (words searched across all firms, never who). The panel sits in flow under the band
 * (Android drops touches outside a parent's bounds), in a ScrollView that keeps the keyboard's
 * taps, so a tap on a search is never lost to the field's blur. The copy is kept offline
 * (encrypted, wiped on sign-out, a 401 and a firm switch); offline, Remove and Clear all are
 * disabled (they need the server) and the saved copy still shows.
 */

/**
 * Ruling 435 (owner 25-11-2026): words, never products. While typing: the matching recent
 * searches (clock, ×), search completions (the typed part plain, the rest bold) with up to two
 * "in <group>" lines under the first, then the brand's store. Empty: recent searches, Trending,
 * Popular stores (A to Z) and the biggest categories. Nothing is read while typing: the words
 * come with the history read (kept offline with it).
 */
export function SearchHistoryPanel({
  history: read,
  onPick,
  onRemove,
  onClear,
  offline = false,
  typed = '',
  onStore,
  onList,
  products = [],
  bought = [],
  onProduct,
}: {
  /** Search redesign (owner 11-12-2026): the products matching what is typed (suggest read). */
  products?: readonly ProductCard[];
  /** Before typing: what the store bought before (the Home read), when there is any. */
  bought?: readonly ProductCard[];
  onProduct?: (id: string) => void;
  history: SearchHistory | undefined;
  onPick: (q: string) => void;
  onRemove: (q: string) => void;
  onClear: () => void;
  /** No connection: Remove and Clear all are off. */
  offline?: boolean;
  /** Ruling 424: what is typed: brand stores to suggest ("HP Store"); empty: the history. */
  typed?: string;
  onStore?: (store: BrandStoreLink) => void;
  /** Ruling 435: an "in <group>" line or a category: opens that list. */
  onList?: (q: ListQuery) => void;
}) {
  // Ruling 500 (owner 02-12-2026, "where is the right side"): the panel spans the screen to its
  // edge on the Duo; only what sits beside the clock keeps clear of it: open, the "Clear all"
  // head; folded (the column reaches lower), the recent searches with their ✕
  const corner = useStatusCorner();
  const folded = useStatusColumn() > 0;
  const clearSection = corner > 0 && folded ? { marginRight: corner } : undefined;
  const clearHead = corner > 0 && !clearSection ? { marginRight: corner } : undefined;
  const empty = typed.trim() === '';
  // Ruling 438: what people search, never a model code; a typed code shows "Search for" only
  const sug = !read || empty ? null : suggestWords(typed, read);
  const idle = read && empty ? emptyPanel(read) : null;
  const searchFor = sug?.searchFor ?? null;
  const recent = idle?.recent ?? sug?.recent ?? [];
  const trending = idle?.trending ?? [];
  const hot = sug?.trending ?? [];
  const words = sug?.words ?? [];
  const scoped = onList ? (sug?.scoped ?? []) : [];
  const stores = onStore ? (sug?.stores ?? []) : [];
  const popular = empty && onStore && read ? popularStores(read.brands ?? []) : [];
  const groups = empty && onList ? topGroups(read?.groups) : [];
  // Search redesign (owner 11-12-2026): typing shows products, brands and categories, grouped
  const found = !empty && onProduct ? products.slice(0, SUGGEST_PRODUCTS) : [];
  const cats = !empty && onList ? typedGroups(typed, read?.groups) : [];
  const boughtRow = empty && onProduct ? bought.slice(0, 10) : [];
  if (
    found.length === 0 &&
    cats.length === 0 &&
    boughtRow.length === 0 &&
    searchFor === null &&
    recent.length === 0 &&
    trending.length === 0 &&
    hot.length === 0 &&
    words.length === 0 &&
    stores.length === 0 &&
    popular.length === 0 &&
    groups.length === 0
  )
    return null;
  /**
   * The words with what is typed in bold (owner 11-12-2026, amending Ruling 435's "the rest
   * bold"); plain when empty or when the words do not hold what is typed.
   */
  const marked = (w: string) =>
    empty
      ? w
      : boldRest(w, typed).map((p, i) => (
          <Text key={i} style={p.bold ? undefined : h.bold}>
            {p.text}
          </Text>
        ));
  const text = (w: string) => (
    <Text style={h.word} numberOfLines={1}>
      {marked(w)}
    </Text>
  );
  const head = (title: string) => (
    <Text style={h.groupHead} accessibilityRole="header">
      {title}
    </Text>
  );
  return (
    <ScrollView
      style={h.panel}
      keyboardShouldPersistTaps="handled"
      accessibilityLabel="Search suggestions"
    >
      <PhotoOnWhite.Provider value>
        {recent.length > 0 && (
          <View style={[h.section, clearSection]}>
            {empty && (
              <View style={[h.head, clearHead]}>
                <Text style={h.title} accessibilityRole="header">
                  Your recent searches
                </Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Clear all your recent searches"
                  accessibilityState={{ disabled: offline }}
                  disabled={offline}
                  onPress={onClear}
                  style={({ pressed }) => [h.clear, pressed && pressedFx]}
                  hitSlop={4}
                >
                  <Text style={[h.link, offline && h.off]}>Clear all</Text>
                </Pressable>
              </View>
            )}
            {recent.map((q) => (
              <View key={q} style={h.row}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Search ${q}`}
                  onPress={() => onPick(q)}
                  style={({ pressed }) => [h.pick, pressed && pressedFx]}
                >
                  <Icon name="clock" size={18} color={t.ink600} />
                  {text(q)}
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Remove ${q} from your searches`}
                  accessibilityState={{ disabled: offline }}
                  disabled={offline}
                  onPress={() => onRemove(q)}
                  style={({ pressed }) => [h.remove, pressed && pressedFx]}
                >
                  <Icon name="close" size={16} color={offline ? t.line300 : t.ink600} />
                </Pressable>
              </View>
            ))}
          </View>
        )}
        {/* Ruling 438: a model code typed: this line only */}
        {searchFor !== null && (
          <View style={h.section}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Search for ${searchFor}`}
              onPress={() => onPick(searchFor)}
              style={({ pressed }) => [h.trend, pressed && pressedFx]}
            >
              <Icon name="search" size={18} color={t.ink600} />
              <Text style={h.word} numberOfLines={1}>
                Search for <Text style={h.bold}>‘{searchFor}’</Text>
              </Text>
            </Pressable>
          </View>
        )}
        {found.length > 0 && (
          <View style={h.section} accessibilityLabel="Matching products">
            {head('Products')}
            {found.map((p) => {
              const v = priceView(p);
              const model = modelText(p.model);
              return (
                <Pressable
                  key={p.id}
                  accessibilityRole="link"
                  accessibilityLabel={`${p.name}${model ? `, model ${model}` : ''}${v?.kind === 'price' ? `, ${v.fig} incl. GST` : ''}`}
                  onPress={() => onProduct?.(p.id)}
                  style={({ pressed }) => [h.prod, pressed && pressedFx]}
                >
                  <Photo
                    id={p.photo?.id}
                    size="thumb"
                    label={p.name}
                    glyph={productGlyph(p.name, p.category)}
                    style={h.prodPhoto}
                  />
                  <View style={h.prodText}>
                    <Text style={h.prodName} numberOfLines={2}>
                      {typedParts(p.name, typed).map((x, i) => (
                        <Text key={i} style={x.typed ? h.bold : undefined}>
                          {x.text}
                        </Text>
                      ))}
                    </Text>
                    <Text style={h.prodSub} numberOfLines={1}>
                      {[
                        model,
                        v?.kind === 'price'
                          ? `${v.fig} incl. GST`
                          : v?.kind === 'ask'
                            ? 'Price on request'
                            : null,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </Text>
                  </View>
                </Pressable>
              );
            })}
          </View>
        )}
        {/* Ruling 438: Trending searches that match, after the recent ones */}
        {hot.length > 0 && (
          <View style={h.section} accessibilityLabel="Trending searches">
            {hot.map((q) => (
              <Pressable
                key={q}
                accessibilityRole="button"
                accessibilityLabel={`Search ${q}, trending`}
                onPress={() => onPick(q)}
                style={({ pressed }) => [h.trend, pressed && pressedFx]}
              >
                <Icon name="trend" size={18} color={t.ink600} />
                {text(q)}
              </Pressable>
            ))}
          </View>
        )}
        {/* Ruling 438: the brand's store near the top, before the completions */}
        {stores.length > 0 && (
          <View style={h.section}>
            {head('Brands')}
            {stores.map((b) => (
              <Pressable
                key={b.slug}
                accessibilityRole="link"
                accessibilityLabel={storeLabel(b.name)}
                onPress={() => onStore?.(b)}
                style={({ pressed }) => [h.trend, pressed && pressedFx]}
              >
                <Icon name="shop" size={18} color={t.ink600} />
                <Text style={h.word} numberOfLines={1}>
                  {marked(storeLabel(b.name))}
                </Text>
              </Pressable>
            ))}
          </View>
        )}
        {cats.length > 0 && (
          <View style={h.section}>
            {head('Categories')}
            {cats.map((g) => (
              <Pressable
                key={g.slug}
                accessibilityRole="link"
                accessibilityLabel={`${g.label}, category`}
                onPress={() => onList?.({ group: g.slug })}
                style={({ pressed }) => [h.trend, pressed && pressedFx]}
              >
                <Icon name="menu" size={18} color={t.ink600} />
                {text(g.label)}
              </Pressable>
            ))}
          </View>
        )}
        {/* Ruling 435: search completions; "in <group>" lines under the first */}
        {words.length > 0 && (
          <View style={h.section} accessibilityLabel="Search suggestions for what is typed">
            {(found.length > 0 || stores.length > 0 || cats.length > 0) && head('Searches')}
            {words.map((q, i) => (
              <Fragment key={q}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Search ${q}`}
                  onPress={() => onPick(q)}
                  style={({ pressed }) => [h.trend, pressed && pressedFx]}
                >
                  <Icon name="search" size={18} color={t.ink600} />
                  {text(q)}
                </Pressable>
                {i === 0 &&
                  scoped.map((s) => (
                    <Pressable
                      key={`in-${s.query.group}`}
                      accessibilityRole="link"
                      accessibilityLabel={`${s.q} in ${s.label}`}
                      onPress={() => onList?.(s.query)}
                      style={({ pressed }) => [h.trend, h.scoped, pressed && pressedFx]}
                    >
                      <Text style={h.inWord} numberOfLines={1}>
                        in <Text style={h.inGroup}>{s.label}</Text>
                      </Text>
                    </Pressable>
                  ))}
              </Fragment>
            ))}
          </View>
        )}
        {/* Ruling 435: every brand store, A to Z (no brand first); owner 11-12-2026: plain text
          chips in one row, no logos */}
        {popular.length > 0 && (
          <View style={h.section}>
            <View style={h.head}>
              <Text style={h.title} accessibilityRole="header">
                Popular brands
              </Text>
            </View>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={h.brandRow}
            >
              {popular.map((b) => (
                <Pressable
                  key={b.slug}
                  accessibilityRole="link"
                  accessibilityLabel={storeLabel(b.name)}
                  onPress={() => onStore?.(b)}
                  style={({ pressed }) => [h.chip, pressed && pressedFx]}
                >
                  <Text style={h.chipText} numberOfLines={1}>
                    {b.name}
                  </Text>
                </Pressable>
              ))}
            </ScrollView>
          </View>
        )}
        {/* Search redesign (owner 11-12-2026): what the store bought before, a short row */}
        {boughtRow.length > 0 && (
          <View style={h.section}>
            <View style={h.head}>
              <Text style={h.title} accessibilityRole="header">
                Bought before
              </Text>
            </View>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
              decelerationRate="fast"
              snapToInterval={BOUGHT_W + 10}
              contentContainerStyle={h.boughtRow}
            >
              {boughtRow.map((p) => (
                <Pressable
                  key={p.id}
                  accessibilityRole="link"
                  accessibilityLabel={p.name}
                  onPress={() => onProduct?.(p.id)}
                  style={({ pressed }) => [h.boughtCard, pressed && pressedFx]}
                >
                  <Photo
                    id={p.photo?.id}
                    size="thumb"
                    label={p.name}
                    glyph={productGlyph(p.name, p.category)}
                    style={h.boughtPhoto}
                  />
                  <Text style={h.boughtName} numberOfLines={2}>
                    {p.name}
                  </Text>
                </Pressable>
              ))}
            </ScrollView>
          </View>
        )}
        {trending.length > 0 && (
          <View style={h.section}>
            <View style={h.head}>
              <Text style={h.title} accessibilityRole="header">
                Trending
              </Text>
            </View>
            {trending.map((q) => (
              <Pressable
                key={q}
                accessibilityRole="button"
                accessibilityLabel={`Search ${q}`}
                onPress={() => onPick(q)}
                style={({ pressed }) => [h.trend, pressed && pressedFx]}
              >
                <Icon name="search" size={18} color={t.ink600} />
                <Text style={h.word} numberOfLines={1}>
                  {q}
                </Text>
              </Pressable>
            ))}
          </View>
        )}
        {groups.length > 0 && (
          <View style={h.section}>
            <View style={h.head}>
              <Text style={h.title} accessibilityRole="header">
                Shop by category
              </Text>
            </View>
            <View style={h.chips}>
              {groups.map((g) => (
                <Pressable
                  key={g.slug}
                  accessibilityRole="link"
                  accessibilityLabel={g.label}
                  onPress={() => onList?.({ group: g.slug })}
                  style={({ pressed }) => [h.chip, pressed && pressedFx]}
                >
                  <Text style={h.chipText}>{g.label}</Text>
                </Pressable>
              ))}
            </View>
          </View>
        )}
      </PhotoOnWhite.Provider>
    </ScrollView>
  );
}

type Body = SearchHistoryResponse;

/** Keep the server's answer as the copy (Remove, Clear all). */
function keep(answer: Body): void {
  queryCache.set(SEARCHES_PATH, { data: answer, asOf: answer.asOf });
}

/**
 * A search was made (the API records it when the results are read): it goes first in the held
 * copy at once, and the history is read again the next time it shows.
 */
export function noteSearch(q: string): void {
  const held = queryCache.peek<Body>(SEARCHES_PATH)?.data;
  if (held?.data && Array.isArray(held.data.recent))
    keep({ ...held, data: { ...held.data, recent: rememberSearch(held.data.recent, q) } });
  queryCache.invalidate(...INVALIDATES.searched);
}

/**
 * Ruling 424: the brand store a search names exactly ("HP", "dell commercial"), from the panel's
 * copy held (its read lists the brands); null when none, or not read yet.
 */
export function exactStore(q: string): BrandStoreHit | null {
  // a brand login: its own brands (it has no panel read)
  const brands = isBrandView()
    ? (brandSearchPanelNow()?.brands ?? [])
    : (queryCache.peek<Body>(SEARCHES_PATH)?.data?.data?.brands ?? []);
  const hit = matchStore(q, storesOf(brands));
  return hit?.exact ? hit : null;
}

/** `POST /catalogue/searches/remove`; the answer is the copy. */
export async function removeSearch(q: string): Promise<void> {
  keep(await apiPost(`${SEARCHES_PATH}/remove`, { q }, SearchHistoryResponse));
}

/** `DELETE /catalogue/searches`; the answer (recent emptied) is the copy. */
export async function clearSearches(): Promise<void> {
  keep(await request('DELETE', SEARCHES_PATH, SearchHistoryResponse));
}

/** The read (only while the panel shows, so only once the field is focused) and the panel. */
export function SearchHistoryRows({
  onPick,
  typed = '',
  onStore,
  onList,
  onProduct,
}: {
  onPick: (q: string) => void;
  typed?: string;
  onStore?: (store: BrandStoreLink) => void;
  onList?: (q: ListQuery) => void;
  /** Search redesign (owner 11-12-2026): a suggested or bought-before product opens its page. */
  onProduct?: (id: string) => void;
}) {
  const q = useAccountQuery(SEARCHES_PATH, SearchHistoryResponse);
  // the products matching what is typed, read a moment after the typing stops (suggest=1: never
  // recorded as a search); the last answer stays while the next is read
  const [settled, setSettled] = useState(typed);
  useEffect(() => {
    const tm = setTimeout(() => setSettled(typed), SUGGEST_WAIT_MS);
    return () => clearTimeout(tm);
  }, [typed]);
  const sq = useAccountQuery(onProduct ? suggestProductsPath(settled) : null, ProductsResponse);
  const [shown, setShown] = useState<readonly ProductCard[]>([]);
  const got = sq.state === 'ok' ? sq.data?.items : undefined;
  useEffect(() => {
    if (got) setShown(got);
  }, [got]);
  // before typing: what the store bought before (the Home read; a brand login has none)
  const home = useAccountQuery(
    onProduct && !isBrandView() ? '/catalogue/home' : null,
    CatalogueHome,
  );
  const bought = home.state === 'ok' ? byLastBought(home.data?.boughtBefore ?? []) : [];
  const { offline } = useOfflineStatus();
  const [busy, setBusy] = useState(false);
  // A failed Remove or Clear all keeps the list as it was (no message: it can be tried again).
  const run = (f: () => Promise<void>) => {
    if (busy || offline) return;
    setBusy(true);
    f()
      .catch(() => undefined)
      .finally(() => setBusy(false));
  };
  return (
    <SearchHistoryPanel
      // Owner 09-12-2026: a brand login's panel is its brands and categories (no history is kept)
      history={
        isBrandView() ? (brandSearchPanelNow() ?? undefined) : q.state === 'ok' ? q.data : undefined
      }
      onPick={onPick}
      onRemove={(x) => run(() => removeSearch(x))}
      onClear={() => run(clearSearches)}
      offline={offline}
      typed={typed}
      onStore={onStore}
      onList={onList}
      onProduct={onProduct}
      products={typed.trim().length >= 2 ? shown : []}
      bought={bought}
    />
  );
}

export { typedParts } from '@mygronext/shared';

/** How long the typing rests before the products are read (ms). */
export const SUGGEST_WAIT_MS = 250;

const BOUGHT_W = 96;

const h = StyleSheet.create({
  // Search redesign (owner 11-12-2026)
  groupHead: {
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 2,
    fontFamily: fontFamily.semibold,
    fontSize: 13,
    color: t.ink600,
  },
  prod: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 64,
    paddingHorizontal: 16,
    paddingVertical: 6,
  },
  prodPhoto: { width: 52, height: 52, borderRadius: 6 },
  prodText: { flex: 1, gap: 2 },
  prodName: { fontFamily: fontFamily.regular, fontSize: 15, lineHeight: 20, color: t.ink900 },
  prodSub: { fontFamily: fontFamily.regular, fontSize: 13, color: t.ink600 },
  brandRow: { gap: 8, paddingHorizontal: 16, paddingBottom: 4 },
  boughtRow: { gap: 10, paddingHorizontal: 16, paddingBottom: 4 },
  boughtCard: { width: BOUGHT_W, gap: 6 },
  boughtPhoto: { width: BOUGHT_W, height: BOUGHT_W, borderRadius: 8 },
  boughtName: { fontFamily: fontFamily.regular, fontSize: 12, lineHeight: 16, color: t.ink900 },
  // Ruling 424: a brand store suggestion's logo box
  logo: {
    width: 64,
    height: 28,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: t.line200,
    borderRadius: 6,
    backgroundColor: t.surface,
  },
  store: { fontFamily: fontFamily.semibold },
  // Ruling 435: a completion's rest in bold; "in Laptop" under the first, under its words
  bold: { fontFamily: fontFamily.bold },
  scoped: { minHeight: 40, paddingLeft: 46 },
  inWord: { flex: 1, fontFamily: fontFamily.regular, fontSize: 14, color: t.ink600 },
  inGroup: { fontFamily: fontFamily.semibold, color: t.ink900 },
  // Popular stores: logo tiles, A to Z; Shop by category: chips
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingHorizontal: 16 },
  tile: {
    width: '31%',
    height: TARGET,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 6,
    borderWidth: 1,
    borderColor: t.line200,
    borderRadius: 8,
    backgroundColor: t.surface,
  },
  /** Ruling 499: five a row on a wide window, not three 250 pt tiles; each in a 20% cell. */
  tilesWide: { gap: 0, rowGap: 8, paddingHorizontal: 12 },
  cellWide: { width: '20%', paddingHorizontal: 4 },
  tileWide: { width: '100%' },
  tileName: { fontFamily: fontFamily.semibold, fontSize: 13, color: t.ink900 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingHorizontal: 16 },
  chip: {
    minHeight: 36,
    justifyContent: 'center',
    paddingHorizontal: 14,
    borderWidth: 1,
    borderColor: t.line300,
    borderRadius: 999,
    backgroundColor: t.surface,
  },
  chipText: { fontFamily: fontFamily.regular, fontSize: 14, color: t.ink900 },
  // Ruling 439: the panel fills the full-screen search under its bar (no dropdown any more)
  panel: { flex: 1, backgroundColor: t.surface },
  section: { paddingBottom: 6 },
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: TARGET,
    paddingLeft: 16,
    paddingRight: 4,
  },
  title: { fontFamily: fontFamily.bold, fontSize: 15, color: t.ink900 },
  clear: { minHeight: TARGET, minWidth: TARGET, justifyContent: 'center', paddingHorizontal: 12 },
  link: { fontFamily: fontFamily.semibold, fontSize: 14, color: t.link },
  off: { color: t.ink500 },
  row: { flexDirection: 'row', alignItems: 'center', minHeight: TARGET },
  pick: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: TARGET,
    paddingLeft: 16,
    paddingRight: 8,
  },
  trend: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: TARGET,
    paddingHorizontal: 16,
  },
  word: { flex: 1, fontFamily: fontFamily.regular, fontSize: 16, color: t.ink900 },
  remove: { width: TARGET, height: TARGET, alignItems: 'center', justifyContent: 'center' },
});
