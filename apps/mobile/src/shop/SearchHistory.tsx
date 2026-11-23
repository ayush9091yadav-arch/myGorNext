import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import {
  INVALIDATES,
  SEARCHES_PATH,
  SearchHistoryResponse,
  rememberSearch,
  type SearchHistory,
} from '@mygronext/shared';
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
  history,
  onPick,
  onRemove,
  onClear,
  offline = false,
}: {
  history: SearchHistory | undefined;
  onPick: (q: string) => void;
  onRemove: (q: string) => void;
  onClear: () => void;
  /** No connection: Remove and Clear all are off. */
  offline?: boolean;
}) {
  if (!history || (history.recent.length === 0 && history.trending.length === 0)) return null;
  return (
    <ScrollView
      style={h.panel}
      keyboardShouldPersistTaps="handled"
      accessibilityLabel="Search suggestions"
    >
      {history.recent.length > 0 && (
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
      {history.trending.length > 0 && (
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

/** `POST /catalogue/searches/remove`; the answer is the copy. */
export async function removeSearch(q: string): Promise<void> {
  keep(await apiPost(`${SEARCHES_PATH}/remove`, { q }, SearchHistoryResponse));
}

/** `DELETE /catalogue/searches`; the answer (recent emptied) is the copy. */
export async function clearSearches(): Promise<void> {
  keep(await request('DELETE', SEARCHES_PATH, SearchHistoryResponse));
}

/** The read (only while the panel shows, so only once the field is focused) and the panel. */
export function SearchHistoryRows({ onPick }: { onPick: (q: string) => void }) {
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
      history={q.state === 'ok' ? q.data : undefined}
      onPick={onPick}
      onRemove={(x) => run(() => removeSearch(x))}
      onClear={() => run(clearSearches)}
      offline={offline}
    />
  );
}

const h = StyleSheet.create({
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
