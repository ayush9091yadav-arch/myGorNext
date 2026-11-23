import { StyleSheet, View } from 'react-native';
import type { Role } from '@mygronext/shared';
import { OfferScreen, OffersScreen } from './OffersScreens';
import { ProductScreen } from './ProductScreen';
import {
  BoughtScreen,
  ProductListScreen,
  ShopMenuScreen,
  ShopSearch,
  useListNames,
} from './ShopScreens';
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

function Screen({ route, role, nav }: { route: ShopRoute; role: Role; nav: ShopNav }) {
  switch (route.name) {
    case 'shop':
      return <ShopMenuScreen code={route.code} nav={nav} role={role} />;
    case 'products':
      return <ListWithNames route={route} role={role} nav={nav} />;
    case 'product':
      return <ProductScreen id={route.id} role={role} nav={nav} />;
    case 'offers':
      return <OffersScreen filter={route.filter} nav={nav} />;
    case 'offer':
      return <OfferScreen id={route.id} role={role} nav={nav} />;
    case 'bought':
      return <BoughtScreen role={role} nav={nav} />;
  }
}

/**
 * The Shop tab (Ruling 131): every screen on the stack stays mounted (memory only) and only the
 * top one shows, so Back returns to the same list, scroll and "Show more" pages.
 */
export function ShopTab({
  stack,
  role,
  from,
  open,
  back,
  findDocument,
}: {
  stack: readonly ShopRoute[];
  role: Role;
  from: 'home' | 'shop';
  open: (r: ShopRoute) => void;
  back: () => void;
  /** Ruling 214: "Find document <n>" on a results screen opens Documents searched for n. */
  findDocument?: (n: string) => void;
}) {
  return (
    <View style={s.fill}>
      <ShopSearch nav={{ open }} />
      {stack.map((route, i) => {
        const nav: ShopNav = {
          open,
          back,
          backLabel: backLabel(stack[i - 1], i === 1 ? from : 'shop'),
          findDocument,
        };
        const top = i === stack.length - 1;
        return (
          <View
            key={`${i}-${JSON.stringify(route)}`}
            style={top ? s.fill : s.hidden}
            importantForAccessibility={top ? 'auto' : 'no-hide-descendants'}
            accessibilityElementsHidden={!top}
          >
            <Screen route={route} role={role} nav={nav} />
          </View>
        );
      })}
    </View>
  );
}

const s = StyleSheet.create({
  fill: { flex: 1 },
  hidden: { display: 'none' },
});
