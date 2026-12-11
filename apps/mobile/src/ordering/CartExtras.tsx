import { StyleSheet, View } from 'react-native';
import { Pressable } from '../ui/Press';
import {
  HomeRecentResponse,
  ProductResponse,
  RECENT_PATH,
  SimilarResponse,
  alsoBought,
  cartExclude,
  cartProductIds,
  mergePicks,
  productPath,
  type Cart,
  type Product,
} from '@mygronext/shared';
import { SectionHeader, Sheet } from '../account/ui';
import { useAccountQuery } from '../account/useAccountQuery';
import { CardPrice, ClampedName, Photo, CATEGORY_GLYPH } from '../shop/ui';
import { useCatalogueHome } from '../shop/ShopScreens';
import { fontFamily, t, TARGET } from '../theme';
import { RailSheet } from './OrdersExtras';
import { pressedFx } from '../ui/ds';

/** The first three cart products' pages (cached reads). */
function useCartProducts(cart: Cart | null): (Product | undefined)[] {
  const ids = cartProductIds(cart);
  const path = (id: string | undefined) => (id ? productPath(id) : null);
  const a = useAccountQuery(path(ids[0]), ProductResponse);
  const b = useAccountQuery(path(ids[1]), ProductResponse);
  const c = useAccountQuery(path(ids[2]), ProductResponse);
  return [a, b, c].map((q) => (q.state === 'ok' ? q.data : undefined));
}

/**
 * Under the cart (owner 27-11-2026, Amazon's cart; also under an empty one): "Customers who
 * bought these also bought" (what dealers buy with the cart's products, from real invoices),
 * then Products related to items in your cart, Buy it again, Your recently viewed items and New
 * launches. Catalogue cards only (final prices incl. GST for price roles); each is left out when
 * empty.
 */
export function CartExtras({
  cart,
  onProduct,
  onShop,
}: {
  cart: Cart | null;
  onProduct?: (id: string) => void;
  onShop?: () => void;
}) {
  const products = useCartProducts(cart);
  const ids = cartProductIds(cart);
  const sim = (id: string | undefined) => (id ? `${productPath(id)}/similar` : null);
  const s1 = useAccountQuery(sim(ids[0]), SimilarResponse);
  const s2 = useAccountQuery(sim(ids[1]), SimilarResponse);
  const s3 = useAccountQuery(sim(ids[2]), SimilarResponse);
  const home = useCatalogueHome();
  const h = home.state === 'ok' ? home.data : undefined;
  const recent = useAccountQuery(RECENT_PATH, HomeRecentResponse);
  const viewed = recent.state === 'ok' ? (recent.data?.recentlyViewed ?? []) : [];
  const inCart = cartExclude(cart);
  const also = alsoBought(
    products.map((p) => p?.boughtTogether),
    inCart,
  );
  const related = mergePicks(
    [s1, s2, s3].map((q) => (q.state === 'ok' ? (q.data?.items ?? []) : [])),
    inCart,
  );
  const open = onProduct ?? (() => undefined);
  return (
    <View style={x.wrap}>
      {also.length > 0 && (
        <Sheet label="Customers who bought these also bought">
          <SectionHeader title="Customers who bought these also bought" quiet />
          {also.map((p) => (
            <Pressable
              key={p.id}
              accessibilityRole="link"
              accessibilityLabel={`Open ${p.name}`}
              disabled={!onProduct}
              onPress={() => open(p.id)}
              style={({ pressed }) => [x.row, pressed && pressedFx]}
            >
              <Photo
                id={p.photo?.id}
                glyph={p.category ? CATEGORY_GLYPH[p.category] : 'box'}
                style={x.art}
              />
              <View style={x.text}>
                <ClampedName style={x.name} lines={2}>
                  {p.name}
                </ClampedName>
                <CardPrice p={p} size={16} />
              </View>
            </Pressable>
          ))}
        </Sheet>
      )}
      <RailSheet title="Products related to items in your cart" items={related} onProduct={open} />
      <RailSheet title="Buy again" items={h?.boughtBefore ?? []} onProduct={open} />
      <RailSheet title="Your recently viewed items" items={viewed} onProduct={open} />
      <RailSheet
        title="New launches"
        items={h?.newLaunches ?? []}
        onProduct={open}
        link={onShop ? 'See all' : undefined}
        onLink={onShop}
      />
    </View>
  );
}

const x = StyleSheet.create({
  wrap: { gap: 8 },
  row: {
    flexDirection: 'row',
    gap: 12,
    alignItems: 'center',
    minHeight: TARGET,
    paddingVertical: 6,
  },
  art: { width: 64, height: 64, borderRadius: 6 },
  text: { flex: 1, gap: 2 },
  name: { fontFamily: fontFamily.regular, fontSize: 14, lineHeight: 19, color: t.link },
});
