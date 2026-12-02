import { StyleSheet, Text, View } from 'react-native';
import {
  BADGE_A11Y,
  BADGE_LABEL,
  cardBadges,
  productBadges,
  type BadgeFacts,
  type ProductBadge,
} from '@mygronext/shared';
import { badge, fontFamily, r } from '../theme';

/**
 * Product badges on the phone (Ruling 408), the web's twins: small rounded labels in the theme's
 * `badge` colours (never yellow: the buttons are gold and amber). Each reads its full words to a
 * screen reader. `card`: at most two, stacked at the photo's top-left. `page`: all, in a row.
 */
const COLOURS: Readonly<Record<ProductBadge, { bg: string; fg: string }>> = {
  offer: { bg: badge.offerBg, fg: badge.offerFg },
  bestseller: { bg: badge.bestsellerBg, fg: badge.bestsellerFg },
  new: { bg: badge.newBg, fg: badge.newFg },
  back: { bg: badge.backBg, fg: badge.backFg },
  bundle: { bg: badge.bundleBg, fg: badge.bundleFg },
};

export function BadgeList({
  list,
  variant,
}: {
  list: readonly ProductBadge[];
  variant: 'card' | 'page';
}) {
  if (list.length === 0) return null;
  return (
    <View
      style={variant === 'card' ? b.card : b.page}
      pointerEvents="none"
      accessibilityLabel={list.map((k) => BADGE_A11Y[k]).join(', ')}
    >
      {list.map((k) => (
        <Text
          key={k}
          accessibilityLabel={BADGE_A11Y[k]}
          // Ruling 422: a long label on a narrow card wraps at a word, never "Back in st…"
          // review P0 point 5: the "Customer offer" chip keeps one line (it shrinks to fit)
          numberOfLines={variant === 'card' && k !== 'offer' ? 2 : 1}
          adjustsFontSizeToFit={k === 'offer'}
          style={[
            b.badge,
            variant === 'page' && b.badgePage,
            { backgroundColor: COLOURS[k].bg, color: COLOURS[k].fg },
            // review P0 point 5: the customer offer is a grey outline chip
            k === 'offer' && { borderWidth: 1, borderColor: badge.offerEdge },
          ]}
        >
          {BADGE_LABEL[k]}
        </Text>
      ))}
    </View>
  );
}

/** A card's badges: the first two by priority. */
export const CardBadges = ({ p }: { p: BadgeFacts }) => (
  <BadgeList list={cardBadges(p)} variant="card" />
);

/** The product page: every badge that applies. */
export const PageBadges = ({ p }: { p: BadgeFacts }) => (
  <BadgeList list={productBadges(p)} variant="page" />
);

/** ", Bestseller in its category, New launch": added to a card's spoken name. */
export const badgeWords = (list: readonly ProductBadge[]): string =>
  list.map((k) => `, ${BADGE_A11Y[k]}`).join('');

const b = StyleSheet.create({
  card: {
    position: 'absolute',
    top: 6,
    left: 6,
    maxWidth: '80%',
    alignItems: 'flex-start',
    gap: 4,
  },
  page: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 6 },
  badge: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: r.badge,
    overflow: 'hidden',
    fontFamily: fontFamily.semibold,
    fontSize: 12, // review P1 point 11: chips 12 px minimum
    lineHeight: 16,
  },
  badgePage: { paddingHorizontal: 8, paddingVertical: 3, fontSize: 12, lineHeight: 16 },
});
