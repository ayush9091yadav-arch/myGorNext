import { StyleSheet, View } from 'react-native';
import type { Role } from '@mygronext/shared';
import { ExplainScreen } from './ExplainScreen';
import { OfferScreen, OffersScreen } from './OffersScreens';
import { ProductScreen } from './ProductScreen';
import { BoughtScreen, ProductListScreen, ShopMenuScreen, useListNames } from './ShopScreens';
import { StackView } from '../nav/StackView';
import { BrandStoreScreen } from './BrandStoreScreen';
import { BundlesContext } from './bundles';
import { t } from '../theme';
import { backLabel, type ShopNav, type ShopRoute } from './model';

function ListWithNames({
  route,
  role,
  nav,
}: {
  route: Extract<ShopRoute, { name: 'products' }>;
  role: Role;
  nav: ShopNav;
}) {
  const names = useListNames(route.query);
  return <ProductListScreen query={route.query} role={role} nav={nav} names={names} />;
}

function Screen({
  route,
  role,
  nav,
  firmName,
  firmCity,
  firmPhone,
}: {
  route: ShopRoute;
  role: Role;
  nav: ShopNav;
  firmName: string;
  firmCity: string | null;
  firmPhone: string;
}) {
  switch (route.name) {
    case 'shop':
      return <ShopMenuScreen code={route.code} nav={nav} role={role} />;
    case 'products':
      return <ListWithNames route={route} role={role} nav={nav} />;
    case 'product':
      return (
        <ProductScreen
          id={route.id}
          role={role}
          nav={nav}
          firmName={firmName}
          firmCity={firmCity}
          firmPhone={firmPhone}
        />
      );
    case 'offers':
      return <OffersScreen filter={route.filter} nav={nav} />;
    case 'offer':
      return <OfferScreen id={route.id} role={role} nav={nav} />;
    case 'bought':
      return <BoughtScreen role={role} nav={nav} />;
    case 'explain':
      return <ExplainScreen route={route} nav={nav} firmName={firmName} />;
    case 'brand':
      return <BrandStoreScreen slug={route.slug} role={role} nav={nav} />;
  }
}

/**
 * The Shop tab (Ruling 131): every screen on the stack stays mounted (memory only) and only the
 * top one shows, so Back returns to the same list, scroll and "Show more" pages. Ruling 388: the
 * stack slides (push and pop) and goes back on a swipe from the left edge (StackView).
 */
export function ShopTab({
  stack,
  role,
  from,
  open,
  back,
  findDocument,
  openLetter,
  openLetters,
  openScheme,
  firmName = '',
  firmCity = null,
  firmPhone = '',
  outsideLabel,
  bundles = false,
  openSearch,
  openCart,
}: {
  stack: readonly ShopRoute[];
  role: Role;
  from: 'home' | 'shop';
  /** Opened from outside Shop: the back label of the first screen (absent: Home). */
  outsideLabel?: string;
  open: (r: ShopRoute) => void;
  back: () => void;
  /** Ruling 214: "Find document <n>" on a results screen opens Documents searched for n. */
  findDocument?: (n: string) => void;
  /** Ruling 416: "Ask at <firm>" on the offer explainer. */
  firmName?: string;
  /** The selected firm's city, when the API sends one (the customer card's foot). */
  firmCity?: string | null;
  /** The default phone on the customer card (the person's own mobile). */
  firmPhone?: string;
  /** Ruling 418: a brand store's letters (a letter, or the list on the brand). */
  openLetter?: (id: string) => void;
  openLetters?: (brandCode: string) => void;
  /** Schemes (owner 04-12-2026): the product page's scheme line opens the scheme. */
  openScheme?: (code: string | null) => void;
  /** Ruling 445: the server's `features.bundles` (the Bundles filter shows only when true). */
  bundles?: boolean;
  /** Product page redesign (owner 11-12-2026): its top bar's search and cart. */
  openSearch?: () => void;
  openCart?: () => void;
}) {
  return (
    <BundlesContext.Provider value={bundles}>
      <View style={s.fill}>
        <StackView
          onBack={back}
          layers={stack.map((route, i) => {
            const nav: ShopNav = {
              open,
              back,
              backLabel: backLabel(stack[i - 1], i === 1 ? from : 'shop', outsideLabel),
              openLetter,
              openLetters,
              scheme: openScheme,
              findDocument,
              search: openSearch,
              cart: openCart,
            };
            // Ruling 388: opened from Home, Back from the first screen goes to Home, never to the
            // Shop menu, so a swipe reveals a plain page there instead of a menu it will not open.
            const node =
              i === 0 && from === 'home' && stack.length > 1 ? (
                <View style={s.floor} />
              ) : (
                <Screen
                  route={route}
                  role={role}
                  nav={nav}
                  firmName={firmName}
                  firmCity={firmCity}
                  firmPhone={firmPhone}
                />
              );
            return { key: `${i}-${JSON.stringify(route)}`, node };
          })}
        />
      </View>
    </BundlesContext.Provider>
  );
}

const s = StyleSheet.create({
  fill: { flex: 1 },
  floor: { flex: 1, backgroundColor: t.floor },
});
