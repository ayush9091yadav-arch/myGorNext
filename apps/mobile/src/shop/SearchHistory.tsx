import { Fragment, useState, type ReactNode } from 'react';
import { ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { Pressable } from '../ui/Press';
import { MEDIUM_FROM } from '../ui/layout';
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
  hasBrandLogo,
  matchStore,
  rememberSearch,
  storeLabel,
  storesOf,
  type BrandStoreHit,
  type BrandStoreLink,
  type SearchHistory,
} from '@mygronext/shared';
import { BrandLogo } from './BrandLogo';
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
}: {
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
  const wideTiles = useWindowDimensions().width >= MEDIUM_FROM;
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
  if (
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
  /** The words with what is typed plain and the rest bold (typing); plain when empty. */
  const text = (w: string) => (
    <Text style={h.word} numberOfLines={1}>
      {empty
        ? w
        : boldRest(w, typed).map((p, i) => (
            <Text key={i} style={p.bold ? h.bold : undefined}>
              {p.text}
            </Text>
          ))}
    </Text>
  );
  return (
    <ScrollView
      style={h.panel}
      keyboardShouldPersistTaps="handled"
      accessibilityLabel="Search suggestions"
    >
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
          {stores.map((b) => (
            <Pressable
              key={b.slug}
              accessibilityRole="link"
              accessibilityLabel={storeLabel(b.name)}
              onPress={() => onStore?.(b)}
              style={({ pressed }) => [h.trend, pressed && pressedFx]}
            >
              <View style={h.logo}>
                {hasBrandLogo(b.slug) ? (
                  <BrandLogo slug={b.slug} box={{ w: 56, h: 22 }} fill={0.5} />
                ) : (
                  <Icon name="shop" size={18} color={t.ink600} />
                )}
              </View>
              <Text style={[h.word, h.store]} numberOfLines={1}>
                {storeLabel(b.name)}
              </Text>
            </Pressable>
          ))}
        </View>
      )}
      {/* Ruling 435: search completions; "in <group>" lines under the first */}
      {words.length > 0 && (
        <View style={h.section} accessibilityLabel="Search suggestions for what is typed">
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
      {/* Ruling 435: every brand store, A to Z (no brand first) */}
      {popular.length > 0 && (
        <View style={h.section}>
          <View style={h.head}>
            <Text style={h.title} accessibilityRole="header">
              Popular brands
            </Text>
          </View>
          <View style={[h.tiles, wideTiles && h.tilesWide]}>
            {popular.map((b) => (
              <Cell key={b.slug} wide={wideTiles}>
                <Pressable
                  key={b.slug}
                  accessibilityRole="link"
                  accessibilityLabel={storeLabel(b.name)}
                  onPress={() => onStore?.(b)}
                  style={({ pressed }) => [h.tile, wideTiles && h.tileWide, pressed && pressedFx]}
                >
                  {hasBrandLogo(b.slug) ? (
                    <BrandLogo slug={b.slug} box={{ w: 72, h: 26 }} fill={0.55} />
                  ) : (
                    <Text style={h.tileName} numberOfLines={1}>
                      {b.name}
                    </Text>
                  )}
                </Pressable>
              </Cell>
            ))}
          </View>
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

/** Ruling 499: a wide window's store tile sits in a fifth-width cell (edges flush). */
function Cell({ wide, children }: { wide: boolean; children: ReactNode }) {
  return wide ? <View style={h.cellWide}>{children}</View> : <>{children}</>;
}

/** The read (only while the panel shows, so only once the field is focused) and the panel. */
export function SearchHistoryRows({
  onPick,
  typed = '',
  onStore,
  onList,
}: {
  onPick: (q: string) => void;
  typed?: string;
  onStore?: (store: BrandStoreLink) => void;
  onList?: (q: ListQuery) => void;
}) {
  const q = useAccountQuery(SEARCHES_PATH, SearchHistoryResponse);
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
    />
  );
}

const h = StyleSheet.create({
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
