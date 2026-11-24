import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import {
  INVALIDATES,
  ProductsResponse,
  SEARCHES_PATH,
  SUGGEST_WAIT_MS,
  rupees,
  suggestCategory,
  suggestModel,
  suggestPath,
  suggestProducts,
  type ListQuery,
  type ProductCard,
  SearchHistoryResponse,
  hasBrandLogo,
  matchStore,
  rememberSearch,
  storeLabel,
  storeSuggestions,
  storesOf,
  type BrandStoreHit,
  type BrandStoreLink,
  type SearchHistory,
} from '@mygronext/shared';
import { BrandLogo } from './BrandLogo';
import { Photo } from './ui';
import { apiPost, request } from '../api/client';
import { Icon } from '../account/icons';
import { useAccountQuery } from '../account/useAccountQuery';
import { queryCache } from '../offline/cache';
import { useOfflineStatus } from '../offline/useOffline';
import { fontFamily, t, TARGET } from '../theme';

/**
 * Ruling 406: the search history under the search band. While the field is focused and empty:
 * "Your recent searches" (the person's own, newest first; each removable, or all at once) and
 * "Trending" (words searched across all firms, never who). The panel sits in flow under the band
 * (Android drops touches outside a parent's bounds), in a ScrollView that keeps the keyboard's
 * taps, so a tap on a search is never lost to the field's blur. The copy is kept offline
 * (encrypted, wiped on sign-out, a 401 and a firm switch); offline, Remove and Clear all are
 * disabled (they need the server) and the saved copy still shows.
 */

/** The panel, hook-free; nothing when both lists are empty. */
export function SearchHistoryPanel({
  history: read,
  onPick,
  onRemove,
  onClear,
  offline = false,
  typed = '',
  onStore,
  products = [],
  category = null,
  onProduct,
  onList,
}: {
  history: SearchHistory | undefined;
  /** Review P1 point 18: up to five products for what is typed, and one category line. */
  products?: readonly ProductCard[];
  category?: { label: string; query: ListQuery } | null;
  onProduct?: (id: string) => void;
  onList?: (q: ListQuery) => void;
  onPick: (q: string) => void;
  onRemove: (q: string) => void;
  onClear: () => void;
  /** No connection: Remove and Clear all are off. */
  offline?: boolean;
  /** Ruling 424: what is typed: brand stores to suggest ("HP Store"); empty: the history. */
  typed?: string;
  onStore?: (store: BrandStoreLink) => void;
}) {
  const empty = typed.trim() === '';
  const stores =
    empty || !onStore || !read ? [] : storeSuggestions(typed, storesOf(read.brands ?? []));
  const history = read && (empty ? read : { ...read, recent: [], trending: [] });
  const shown = empty ? [] : products;
  const line = empty ? null : category;
  if (
    (!history ||
      (history.recent.length === 0 && history.trending.length === 0 && stores.length === 0)) &&
    shown.length === 0 &&
    line === null
  )
    return null;
  return (
    <ScrollView
      style={h.panel}
      keyboardShouldPersistTaps="handled"
      accessibilityLabel="Search suggestions"
    >
      {stores.length > 0 && (
        <View style={h.section}>
          {stores.map((b) => (
            <Pressable
              key={b.slug}
              accessibilityRole="link"
              accessibilityLabel={storeLabel(b.name)}
              onPress={() => onStore?.(b)}
              style={h.trend}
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
      {/* review P1 point 18: up to five products and one category line under the store */}
      {shown.length > 0 && (
        <View style={h.section} accessibilityLabel="Products">
          {shown.map((p) => (
            <Pressable
              key={p.id}
              accessibilityRole="link"
              accessibilityLabel={p.name}
              onPress={() => onProduct?.(p.id)}
              style={h.product}
            >
              <Photo id={p.photo?.id} style={h.photo} />
              <View style={h.prod}>
                <Text style={h.model} numberOfLines={1}>
                  {suggestModel(p)}
                </Text>
                <Text style={h.name} numberOfLines={1}>
                  {p.name}
                </Text>
              </View>
              {p.price?.amountInclGst ? (
                <Text style={h.price}>{rupees(p.price.amountInclGst)}</Text>
              ) : null}
            </Pressable>
          ))}
        </View>
      )}
      {line && (
        <View style={h.section}>
          <Pressable
            accessibilityRole="link"
            accessibilityLabel={line.label}
            onPress={() => onList?.(line.query)}
            style={h.trend}
          >
            <Icon name="search" size={18} color={t.ink600} />
            <Text style={h.word} numberOfLines={1}>
              {line.label}
            </Text>
          </Pressable>
        </View>
      )}
      {history && history.recent.length > 0 && (
        <View style={h.section}>
          <View style={h.head}>
            <Text style={h.title} accessibilityRole="header">
              Your recent searches
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Clear all your recent searches"
              accessibilityState={{ disabled: offline }}
              disabled={offline}
              onPress={onClear}
              style={h.clear}
              hitSlop={4}
            >
              <Text style={[h.link, offline && h.off]}>Clear all</Text>
            </Pressable>
          </View>
          {history.recent.map((q) => (
            <View key={q} style={h.row}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Search ${q}`}
                onPress={() => onPick(q)}
                style={h.pick}
              >
                <Icon name="clock" size={18} color={t.ink600} />
                <Text style={h.word} numberOfLines={1}>
                  {q}
                </Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Remove ${q} from your searches`}
                accessibilityState={{ disabled: offline }}
                disabled={offline}
                onPress={() => onRemove(q)}
                style={h.remove}
              >
                <Icon name="close" size={16} color={offline ? t.line300 : t.ink600} />
              </Pressable>
            </View>
          ))}
        </View>
      )}
      {history && history.trending.length > 0 && (
        <View style={h.section}>
          <View style={h.head}>
            <Text style={h.title} accessibilityRole="header">
              Trending
            </Text>
          </View>
          {history.trending.map((q) => (
            <Pressable
              key={q}
              accessibilityRole="button"
              accessibilityLabel={`Search ${q}`}
              onPress={() => onPick(q)}
              style={h.trend}
            >
              <Icon name="search" size={18} color={t.ink600} />
              <Text style={h.word} numberOfLines={1}>
                {q}
              </Text>
            </Pressable>
          ))}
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
  const held = queryCache.peek<Body>(SEARCHES_PATH)?.data;
  const hit = matchStore(q, storesOf(held?.data?.brands ?? []));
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
  onProduct,
  onList,
}: {
  onPick: (q: string) => void;
  typed?: string;
  onStore?: (store: BrandStoreLink) => void;
  onProduct?: (id: string) => void;
  onList?: (q: ListQuery) => void;
}) {
  const q = useAccountQuery(SEARCHES_PATH, SearchHistoryResponse);
  // Review P1 point 18: the products for what is typed, read once typing rests (suggest=1: the
  // words are never recorded as a search)
  const [resting, setResting] = useState('');
  useEffect(() => {
    const id = setTimeout(() => setResting(typed), SUGGEST_WAIT_MS);
    return () => clearTimeout(id);
  }, [typed]);
  const path = onProduct && resting === typed ? suggestPath(typed) : null;
  const sq = useAccountQuery(path, ProductsResponse);
  const sd = sq.state === 'ok' && path !== null ? sq.data : undefined;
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
      history={q.state === 'ok' ? q.data : undefined}
      onPick={onPick}
      onRemove={(x) => run(() => removeSearch(x))}
      onClear={() => run(clearSearches)}
      offline={offline}
      typed={typed}
      onStore={onStore}
      products={sd ? suggestProducts(sd) : []}
      category={sd && onList ? suggestCategory(sd, typed) : null}
      onProduct={onProduct}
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
  // review P1 point 18: a suggested product: 48 px photo, the model in bold, the price
  product: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 60,
    paddingHorizontal: 16,
    paddingVertical: 6,
  },
  photo: { width: 48, height: 48, aspectRatio: undefined },
  prod: { flex: 1, minWidth: 0 },
  model: { fontFamily: fontFamily.bold, fontSize: 15, color: t.ink900 },
  name: { fontFamily: fontFamily.regular, fontSize: 13, color: t.ink700 },
  price: {
    fontFamily: fontFamily.bold,
    fontSize: 15,
    color: t.ink900,
    fontVariant: ['tabular-nums'],
  },
  panel: {
    maxHeight: 380,
    backgroundColor: t.surface,
    borderBottomWidth: 1,
    borderBottomColor: t.line300,
  },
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
  link: { fontFamily: fontFamily.semibold, fontSize: 14, color: t.amber800 },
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
