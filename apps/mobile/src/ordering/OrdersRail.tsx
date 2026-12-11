import { useEffect, useState } from 'react';
import { StyleSheet, Text } from 'react-native';
import { Pressable } from '../ui/Press';
import { EdgeScroll } from '../ui/Bleed';
import { Photo } from '../shop/ui';
import type { OrderSummary } from '@mygronext/shared';
import { istParts, SectionHeader, Sheet } from '../account/ui';
import { fontFamily, r, t, TARGET } from '../theme';
import { orderingApi } from './api';
import { StatusText } from './OrdersScreen';
import { pressedFx } from '../ui/ds';

/** At most this many orders on the You page rail. */
const RAIL_MAX = 8;

/**
 * "Your Orders": the latest orders as a rail; nothing at all when there are none. Ruling 452: the
 * state as a dot and words (as in Orders), the header the quieter list header. Pure.
 */
export function OrdersRailView({
  items,
  onOpen,
  onAll,
}: {
  items: readonly OrderSummary[];
  onOpen: (id: string) => void;
  onAll: () => void;
}) {
  if (items.length === 0) return null;
  return (
    <Sheet label="Your Orders" dense>
      <SectionHeader quiet title="Your Orders" link="See all" onLink={onAll} />
      <EdgeScroll horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={y.rail}>
        {items.slice(0, RAIL_MAX).map((x) => (
          <Pressable
            key={x.id}
            accessibilityRole="link"
            accessibilityLabel={`Order ${x.ref}`}
            onPress={() => onOpen(x.id)}
            style={({ pressed }) => [y.railCard, pressed && pressedFx]}
          >
            {/* owner 27-11 ("looks empty"; Amazon's Your Orders tiles): the first product's photo */}
            <Photo
              id={x.preview?.find((p) => p.photoId)?.photoId ?? x.photos[0]?.id}
              glyph="orders"
              style={y.photo}
            />
            <Text style={y.railNo} numberOfLines={1}>
              {x.ref}
            </Text>
            <Text style={y.railMeta}>{istParts(x.createdAt).date}</Text>
            <StatusText state={x.state} />
          </Pressable>
        ))}
      </EdgeScroll>
    </Sheet>
  );
}

export function OrdersRail({ onOpen, onAll }: { onOpen: (id: string) => void; onAll: () => void }) {
  const [items, setItems] = useState<OrderSummary[]>([]);
  useEffect(() => {
    let live = true;
    orderingApi.orders().then(
      (x) => live && setItems(x),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, []);
  return <OrdersRailView items={items} onOpen={onOpen} onAll={onAll} />;
}

const y = StyleSheet.create({
  rail: { gap: 8, paddingBottom: 4 },
  railCard: {
    width: 148,
    gap: 4,
    minHeight: TARGET,
    padding: 10,
    borderWidth: 1,
    borderColor: t.line300,
    borderRadius: r.card,
    backgroundColor: t.surface,
  },
  photo: { width: '100%', aspectRatio: 1, borderRadius: 6 },
  railNo: { flexShrink: 1, fontFamily: fontFamily.semibold, fontSize: 14, color: t.ink900 },
  railMeta: { fontFamily: fontFamily.regular, fontSize: 13, lineHeight: 17, color: t.ink600 },
});
