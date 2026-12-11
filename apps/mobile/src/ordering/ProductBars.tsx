import { useContext, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { Product } from '@mygronext/shared';
import { Pressable } from '../ui/Press';
import { Icon } from '../account/icons';
import { tabBadge } from '../account/TabBar';
import { OrderingContext, keptOnPhone } from './context';
import { Btn, Stepper } from './ui';
import { tap, warning } from '../haptics';
import { WishButton } from '../wishlist/WishlistScreen';
import { useBottomInset } from '../ui/useLayout';
import { backIcon, backWords, isAndroid, shareIcon } from '../ui/platform';
import { TEXT_CAP, pressedFx } from '../ui/ds';
import { fontFamily, t } from '../theme';
import { AskPrice } from '../shop/AskPrice';
import { priceView } from '../shop/ui';

/**
 * Product page redesign (owner 11-12-2026): the page's one top bar in place of the search band,
 * the store line, the announcement and "Back to …". Back in the platform's way (iOS "‹ Results",
 * Android ←), then search, share, the Wish List heart and the cart with its count.
 */
export function ProductTopBar({
  label,
  onBack,
  onSearch,
  onShare,
  productId,
  onCart,
  onWishError,
}: {
  /** The screen under this one ("Results", "Home"). */
  label: string;
  onBack: () => void;
  onSearch?: () => void;
  /** Absent: no share (a brand login). */
  onShare?: () => void;
  /** Absent: no heart (a brand login keeps no Wish List). */
  productId?: string;
  onCart?: () => void;
  onWishError?: (text: string) => void;
}) {
  const ordering = useContext(OrderingContext);
  const badge = tabBadge(ordering?.units ?? 0);
  const android = isAndroid();
  return (
    <View style={b.top} accessibilityRole="toolbar">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Back to ${label}`}
        onPress={onBack}
        hitSlop={6}
        style={({ pressed }) => [b.back, android && b.backAndroid, pressed && pressedFx]}
      >
        <Icon name={backIcon()} size={android ? 24 : 22} color={t.ink900} />
        {!android && (
          <Text maxFontSizeMultiplier={TEXT_CAP.tight} style={b.backText} numberOfLines={1}>
            {backWords(label)}
          </Text>
        )}
      </Pressable>
      <View style={b.actions}>
        {onSearch && (
          <Pressable
            accessibilityRole="search"
            accessibilityLabel="Search products"
            onPress={onSearch}
            style={({ pressed }) => [b.icon, pressed && pressedFx]}
          >
            <Icon name="search" size={22} color={t.ink900} />
          </Pressable>
        )}
        {onShare && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Share this product"
            accessibilityHint="Shares the product details and photo, no price"
            onPress={onShare}
            style={({ pressed }) => [b.icon, pressed && pressedFx]}
          >
            <Icon name={shareIcon()} size={22} color={t.ink900} />
          </Pressable>
        )}
        {productId && <WishButton productId={productId} icon onError={onWishError} />}
        {onCart && ordering && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={badge ? `Cart, ${badge} units` : 'Cart'}
            onPress={onCart}
            style={({ pressed }) => [b.icon, pressed && pressedFx]}
          >
            <Icon name="cart" size={23} color={t.ink900} />
            {badge && (
              <View style={b.badge} pointerEvents="none">
                <Text maxFontSizeMultiplier={TEXT_CAP.tight} style={b.badgeText}>
                  {badge}
                </Text>
              </View>
            )}
          </Pressable>
        )}
      </View>
    </View>
  );
}

/** The bar's add state, hook-free for tests: units, the add, and a problem's words. */
export function AddBarView({
  units,
  onUnits,
  onAdd,
  busy,
  problem,
}: {
  units: number;
  onUnits: (n: number) => void;
  onAdd: () => void;
  busy: boolean;
  problem: string | null;
}) {
  return (
    <>
      {problem !== null && (
        <Text style={b.problem} accessibilityRole="alert">
          {problem}
        </Text>
      )}
      <View style={b.row} accessibilityLabel="Add to cart">
        <Stepper units={units} onUnits={onUnits} disabled={busy} />
        <View style={b.grow}>
          <Btn label={busy ? 'Adding…' : 'Add to cart'} tone="gold" busy={busy} onPress={onAdd} />
        </View>
      </View>
    </>
  );
}

/** The bar's height without the space under it (the floating tab bar's, or the safe area). */
export const ADD_BAR_H = 66;

/**
 * Product page redesign (owner 11-12-2026): the fixed action bar at the foot of the page, right
 * above the tab bar (on iPhone the floating pill sits on the bar's white foot, so the two never
 * overlap and nothing scrolls between them). Units and "Add to cart" for a priced product while
 * ordering is on; "Ask the price" for a price on request; nothing otherwise. "Added to cart"
 * then shows as the cart's snackbar (or its suggestions sheet), as for every add.
 */
export function ProductAddBar({ p }: { p: Product }) {
  const ordering = useContext(OrderingContext);
  const under = useBottomInset();
  const [units, setUnits] = useState(1);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const v = priceView(p);
  const ask = v?.kind === 'ask';
  if (!ask && !(v?.kind === 'price' && ordering)) return null;
  const onAdd = async () => {
    if (busy || !ordering) return;
    tap();
    setBusy(true);
    setProblem(null);
    const out = await ordering.add(p.id, units);
    const kept = keptOnPhone(out);
    if (out !== null && !kept) warning();
    setBusy(false);
    setProblem(out !== null && !kept ? out : null);
    if (out === null) setUnits(1);
  };
  return (
    <View style={[b.bar, { paddingBottom: under + 8 }]} accessibilityLabel="Add to cart bar">
      {ask ? (
        <View style={b.row}>
          <AskPrice name={p.name} big />
        </View>
      ) : (
        <AddBarView
          units={units}
          onUnits={setUnits}
          onAdd={() => void onAdd()}
          busy={busy}
          problem={problem}
        />
      )}
    </View>
  );
}

const b = StyleSheet.create({
  top: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    height: 52,
    paddingLeft: 4,
    paddingRight: 4,
    backgroundColor: t.surface,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: t.line300,
  },
  back: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    minHeight: 44,
    paddingLeft: 4,
    paddingRight: 8,
    flexShrink: 1,
  },
  backAndroid: { width: 48, justifyContent: 'center', paddingLeft: 0, paddingRight: 0 },
  backText: { fontFamily: fontFamily.regular, fontSize: 17, color: t.ink900, flexShrink: 1 },
  actions: { flexDirection: 'row', alignItems: 'center' },
  icon: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  badge: {
    position: 'absolute',
    top: 3,
    right: 1,
    minWidth: 18,
    height: 18,
    paddingHorizontal: 4,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: t.btnPrimary,
  },
  badgeText: { fontFamily: fontFamily.bold, fontSize: 11, color: t.ink900 },
  bar: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingTop: 8,
    paddingHorizontal: 16,
    gap: 6,
    backgroundColor: t.surface,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: t.line300,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    width: '100%',
    maxWidth: 560,
    alignSelf: 'center',
  },
  grow: { flex: 1 },
  problem: {
    fontFamily: fontFamily.medium,
    fontSize: 13,
    color: t.red700,
    maxWidth: 560,
    alignSelf: 'center',
    width: '100%',
  },
});
