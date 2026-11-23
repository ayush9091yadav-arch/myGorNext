import { useEffect } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import {
  HomeRecentResponse,
  INVALIDATES,
  KEEP_SHOPPING_THUMBS,
  RECENT_PATH,
  type HomeRecent,
  type KeepShoppingGroup,
} from '@mygronext/shared';
import { Icon } from '../account/icons';
import { SectionHeader, Sheet } from '../account/ui';
import { useAccountQuery } from '../account/useAccountQuery';
import { queryCache } from '../offline/cache';
import { fontFamily, r, t, TARGET } from '../theme';
import { usage } from '../usage';
import type { ShopRoute } from './model';
import { Photo, ProductRail } from './ui';

/**
 * Ruling 406: Home's own rows after the catalogue rails, Amazon's "Keep shopping for" and "Your
 * recently viewed items", from `GET /catalogue/home/recent` (per person, kept offline with the
 * other Home reads). A row with nothing in it, or a read that failed, renders nothing.
 */

const CARD = 176;
const THUMB = (CARD - 2 * 10 - 8) / 2;

/** One "Keep shopping for" card: the group's name (opens its list) over a 2x2 of its products. */
function KeepCard({ g, open }: { g: KeepShoppingGroup; open: (r: ShopRoute) => void }) {
  const cells = Array.from({ length: KEEP_SHOPPING_THUMBS }, (_, i) => g.products[i]);
  return (
    <View style={k.card}>
      <Pressable
        accessibilityRole="link"
        accessibilityLabel={`Keep shopping for ${g.group.name}`}
        onPress={() => open({ name: 'products', query: { group: g.group.slug } })}
        style={k.cardHead}
      >
        <Text style={k.cardTitle} numberOfLines={1}>
          {g.group.name}
        </Text>
        <Icon name="chevron" size={16} color={t.ink700} />
      </Pressable>
      <View style={k.thumbs}>
        {cells.map((p, i) =>
          p ? (
            <Pressable
              key={p.id}
              accessibilityRole="link"
              accessibilityLabel={p.name}
              onPress={() => open({ name: 'product', id: p.id })}
              style={k.thumb}
            >
              <Photo id={p.photo?.id ?? null} style={k.thumbPhoto} />
            </Pressable>
          ) : (
            <View key={`empty-${i}`} style={[k.thumb, k.thumbEmpty]} />
          ),
        )}
      </View>
    </View>
  );
}

/** The two rows, hook-free (each nothing when empty). */
export function RecentRowsView({
  data,
  open,
}: {
  data: HomeRecent | undefined;
  open: (r: ShopRoute) => void;
}) {
  if (!data || (data.keepShopping.length === 0 && data.recentlyViewed.length === 0)) return null;
  return (
    <>
      {data.keepShopping.length > 0 && (
        <Sheet label="Keep shopping for">
          <SectionHeader title="Keep shopping for" />
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={k.rail}
          >
            {data.keepShopping.map((g) => (
              <KeepCard key={g.group.slug} g={g} open={open} />
            ))}
          </ScrollView>
        </Sheet>
      )}
      {data.recentlyViewed.length > 0 && (
        <Sheet label="Your recently viewed items">
          <SectionHeader title="Your recently viewed items" />
          <ProductRail items={data.recentlyViewed} onOpen={(id) => open({ name: 'product', id })} />
        </Sheet>
      )}
    </>
  );
}

/**
 * When Home shows: the product views still waiting on this phone are sent first (online), then
 * the read is asked again, so a product just seen is in "Your recently viewed items".
 */
export function refreshRecent(): void {
  if (queryCache.getStatus().offline || usage.size() === 0) return;
  void usage.flush().then(
    () => queryCache.invalidate(...INVALIDATES.productViewed),
    () => undefined,
  );
}

/** The read and the view; nothing while it loads or when it failed. */
export function RecentRows({ open }: { open: (r: ShopRoute) => void }) {
  const q = useAccountQuery(RECENT_PATH, HomeRecentResponse);
  useEffect(refreshRecent, []);
  return <RecentRowsView data={q.state === 'ok' ? q.data : undefined} open={open} />;
}

const k = StyleSheet.create({
  rail: { gap: 10, paddingRight: 16 },
  card: {
    width: CARD,
    padding: 10,
    gap: 6,
    borderWidth: 1,
    borderColor: t.line200,
    borderRadius: r.card,
    backgroundColor: t.surface,
  },
  cardHead: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: TARGET },
  cardTitle: { flex: 1, fontFamily: fontFamily.bold, fontSize: 15, color: t.ink900 },
  thumbs: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  thumb: { width: THUMB, height: THUMB },
  thumbPhoto: { width: THUMB, height: THUMB },
  thumbEmpty: { borderRadius: r.tile, backgroundColor: t.tile },
});
