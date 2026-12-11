import { useEffect } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Pressable } from '../ui/Press';
import { EdgeScroll } from '../ui/Bleed';
import {
  HomeRecentResponse,
  INVALIDATES,
  KEEP_SHOPPING_THUMBS,
  RECENT_PATH,
  type HomeRecent,
  type KeepShoppingGroup,
} from '@mygronext/shared';
import { Icon } from '../account/icons';
import { SectionHeader, Sheet, useCardRow } from '../account/ui';
import { useAccountQuery } from '../account/useAccountQuery';
import { queryCache } from '../offline/cache';
import { fontFamily, r, t, TARGET } from '../theme';
import { usage } from '../usage';
import type { ShopRoute } from './model';
import { Photo, ProductRail } from './ui';
import { useContentWidth, useWindow } from '../ui/useLayout';
import { keepWidth } from '../ui/layout';
import { pressedFx } from '../ui/ds';

/**
 * Ruling 406: Home's own rows after the catalogue rails, Amazon's "Keep shopping for" and "Your
 * recently viewed items", from `GET /catalogue/home/recent` (per person, kept offline with the
 * other Home reads). A row with nothing in it, or a read that failed, renders nothing.
 */

/**
 * Keep shopping for (owner 24-11: compact and balanced): one group spans the width with its
 * viewed products in one row; two share the width as 2 x 2s; three or more scroll. Real photos
 * only (never a blank tile); the whole card opens the group's list.
 */
const GAP = 10;
const PAD = 10;
const TILE_GAP = 6;
/** Card and photo-area sizes on a screen `width` wide, for `n` groups. */
export function keepLayout(n: number, width: number): { card: number; area: number; row: boolean } {
  const inner = width - 32;
  if (n <= 1) return { card: inner, area: 72, row: true };
  const card = n === 2 ? Math.floor((inner - GAP) / 2) : Math.floor((inner - GAP) / 2.25);
  return { card, area: Math.min(140, card - 2 * PAD), row: false };
}

/**
 * The photos as a mosaic that always fills its square (owner 24-11: never a blank tile or a
 * hole): 1 fills it, 2 side by side, 3 = one tall + two, 4 = a 2 x 2. In a one-group card,
 * one row of up to 4 beside the name.
 */
export function mosaic(n: number, area: number, row: boolean): { w: number; h: number }[] {
  if (row) return Array.from({ length: n }, () => ({ w: area, h: area }));
  const half = (area - TILE_GAP) / 2;
  if (n === 1) return [{ w: area, h: area }];
  if (n === 2)
    return [
      { w: half, h: area },
      { w: half, h: area },
    ];
  if (n === 3)
    return [
      { w: half, h: area },
      { w: half, h: half },
      { w: half, h: half },
    ];
  return Array.from({ length: 4 }, () => ({ w: half, h: half }));
}

/** One "Keep shopping for" card: the group's name and its viewed products; opens the group. */
function KeepCard({
  g,
  open,
  size,
}: {
  g: KeepShoppingGroup;
  open: (r: ShopRoute) => void;
  size: { card: number; area: number; row: boolean };
}) {
  // Ruling 433 (point 78): four photos of four products, each filling its cell; with fewer, one
  // photo filling the card (never a small picture in an empty grey slab)
  const all = g.products.filter((p) => p.photo !== null);
  const shown =
    all.length >= KEEP_SHOPPING_THUMBS ? all.slice(0, KEEP_SHOPPING_THUMBS) : all.slice(0, 1);
  const tiles = mosaic(shown.length, size.area, size.row);
  const photo = (i: number) => {
    const p = shown[i];
    const d = tiles[i];
    return p && d ? (
      <Photo
        key={p.id}
        id={p.photo?.id ?? null}
        style={{ width: d.w, height: d.h, borderRadius: r.tile }}
      />
    ) : null;
  };
  const head = (
    <View style={[k.cardHead, size.row && k.cardHeadRow]}>
      <View style={k.headText}>
        <Text style={k.cardTitle} numberOfLines={1}>
          {g.group.name}
        </Text>
        {size.row && <Text style={k.more}>See all {g.group.name}</Text>}
      </View>
      <Icon name="chevron" size={16} color={t.ink700} />
    </View>
  );
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={`Keep shopping for ${g.group.name}`}
      onPress={() => open({ name: 'products', query: { group: g.group.slug } })}
      style={({ pressed }) => [
        k.card,
        { width: size.card },
        size.row && k.cardRow,
        pressed && pressedFx,
      ]}
    >
      {!size.row && head}
      {size.row || shown.length !== 3 ? (
        <View
          style={[
            k.thumbs,
            { width: size.row ? undefined : size.area, gap: size.row ? 8 : TILE_GAP },
          ]}
        >
          {shown.map((_, i) => photo(i))}
        </View>
      ) : (
        <View style={[k.thumbs, { width: size.area, gap: TILE_GAP, flexWrap: 'nowrap' }]}>
          {photo(0)}
          <View style={{ gap: TILE_GAP }}>
            {photo(1)}
            {photo(2)}
          </View>
        </View>
      )}
      {size.row && head}
    </Pressable>
  );
}

/** The two rows, hook-free (each nothing when empty). */
export function RecentRowsView({
  data,
  open,
  width = 390,
}: {
  /** Ruling 511 (superseded 11-12-2026: every Home row now runs to its card's edge). */
  bleed?: boolean;
  data: HomeRecent | undefined;
  open: (r: ShopRoute) => void;
  /** The screen's width (the cards share it). */
  width?: number;
}) {
  const row = useCardRow(2);
  const keep = (data?.keepShopping ?? []).filter((g) => g.products.some((p) => p.photo !== null));
  if (!data || (keep.length === 0 && data.recentlyViewed.length === 0)) return null;
  const size = keepLayout(keep.length, width);
  return (
    <>
      {keep.length > 0 && (
        <Sheet label="Keep shopping for">
          <SectionHeader accent title="Keep shopping for" />
          <EdgeScroll
            horizontal
            scrollEnabled={keep.length > 2}
            showsHorizontalScrollIndicator={false}
            // owner 11-12-2026: like every Home row, it runs to its card's own edge (clipped there)
            style={row.scroll}
            contentContainerStyle={[k.rail, row.content]}
            snapToInterval={size.card + GAP}
          >
            {keep.map((g) => (
              <KeepCard key={g.group.slug} g={g} open={open} size={size} />
            ))}
          </EdgeScroll>
        </Sheet>
      )}
      {data.recentlyViewed.length > 0 && (
        <Sheet label="Your recently viewed items">
          <SectionHeader accent title="Your recently viewed items" />
          <ProductRail
            home
            items={data.recentlyViewed}
            onOpen={(id) => open({ name: 'product', id })}
          />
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
  const win = useWindow();
  // Ruling 471: on a wide window the cards keep a phone card's size (not 430 pt with one photo)
  const content = useContentWidth();
  const width = keepWidth(win.width, content);
  useEffect(refreshRecent, []);
  return (
    <RecentRowsView
      data={q.state === 'ok' ? q.data : undefined}
      open={open}
      width={width}
      bleed={content >= 520}
    />
  );
}

const k = StyleSheet.create({
  rail: { gap: GAP },
  card: {
    minHeight: TARGET,
    padding: PAD,
    gap: 6,
    borderWidth: 1,
    borderColor: t.line200,
    borderRadius: r.card,
    backgroundColor: t.surface,
  },
  // the whole card is the link (well over 44 pt); the head is one line
  cardHead: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 24 },
  cardRow: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  cardHeadRow: { flex: 1 },
  headText: { flex: 1, minWidth: 0 },
  more: { fontFamily: fontFamily.regular, fontSize: 13, color: t.ink700, marginTop: 2 },
  cardTitle: { flex: 1, fontFamily: fontFamily.bold, fontSize: 15, color: t.ink900 },
  thumbs: { flexDirection: 'row', flexWrap: 'wrap' },
});
