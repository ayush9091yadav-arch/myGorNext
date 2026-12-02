import {} from 'react-native';
import { EdgeScroll } from '../ui/Bleed';
import { useReadable } from '../ui/Readable';
import { orderRef } from '@mygronext/shared';
import { BackRow } from '../shop/ui';
import { CartScreen } from './CartScreen';
import { orderBackLabel, type OrderRoute } from './model';
import { OrderScreen, OrdersScreen } from './OrdersScreen';
import { ReviewScreen, SentView } from './ReviewScreen';
import { o } from './ui';

/**
 * The ordering screens (plan 13) over the open tab: only the top one is mounted, so the cart and
 * the review are read fresh each time they open. `from` names the tab under them.
 */
export function OrderingStack({
  stack,
  from,
  open,
  back,
  close,
  onDocument,
  onShop,
  onProduct,
  deliveries = false,
}: {
  stack: readonly OrderRoute[];
  from: string;
  open: (r: OrderRoute) => void;
  back: () => void;
  close: () => void;
  onDocument: (n: string) => void;
  onShop: () => void;
  /** Owner 25-11: the cart's photo and name open the product (absent: a role without Shop). */
  onProduct?: (productId: string) => void;
  /** Deliveries on (Me features): the order tracker ends with Delivered. */
  deliveries?: boolean;
}) {
  const readable = useReadable();
  const top = stack[stack.length - 1];
  if (!top) return null;
  const label = orderBackLabel(stack[stack.length - 2], from);
  switch (top.name) {
    case 'cart':
      return (
        <CartScreen
          backLabel={label}
          onBack={back}
          onReview={() => open({ name: 'review' })}
          onOrders={() => open({ name: 'orders' })}
          onProduct={onProduct}
        />
      );
    case 'review':
      return (
        <ReviewScreen
          backLabel={label}
          onBack={back}
          onSent={(d) => open({ name: 'sent', id: d.id, ref: d.ref })}
        />
      );
    case 'sent':
      return (
        <EdgeScroll style={o.scroll} contentContainerStyle={readable(o.gap)}>
          <BackRow label={from} onPress={close} />
          <SentView
            orderRef={top.ref || orderRef(top.id)}
            onOrder={() => open({ name: 'order', id: top.id })}
            onShop={onShop}
          />
        </EdgeScroll>
      );
    case 'orders':
      return (
        <OrdersScreen
          backLabel={label}
          onBack={back}
          onOpen={(id) => open({ name: 'order', id })}
          onProduct={onProduct}
          onShop={onShop}
          onDocument={onDocument}
          deliveries={deliveries}
        />
      );
    case 'order':
      return (
        <OrderScreen
          key={top.id}
          id={top.id}
          backLabel={label}
          onBack={back}
          onDocument={onDocument}
          deliveries={deliveries}
        />
      );
  }
}
