import type { CaptureScreen } from '@mygronext/shared';
import type { Tab } from '../account/model';
import type { ShopRoute } from '../shop/model';

/**
 * Which open screen is protected (Rulings 220, 233), or null: Home (account figures and priced
 * rails), every Shop screen, Outstanding, Ledger, Documents and Account (this year's purchases,
 * recent receipts, cheques in hand). Notifications (under Home; a notice never carries an
 * amount) and Report a problem (under Account) are not. Plan 13 (Ruling 264): an open ordering
 * screen (cart, review, the WhatsApp code, sent, the orders and an order) is always protected,
 * under its own name, whatever tab it opened over.
 */
export function protectedScreenFor(
  tab: Tab,
  overlay: 'notifications' | 'report' | null,
  shopTop: ShopRoute['name'] | undefined,
  orderScreen: CaptureScreen | null = null,
): CaptureScreen | null {
  if (orderScreen !== null) return orderScreen;
  if (overlay !== null) return null;
  switch (tab) {
    case 'home':
      return 'home';
    case 'shop':
      return shopTop === 'product'
        ? 'product'
        : shopTop === 'offers' || shopTop === 'offer'
          ? 'offers'
          : 'shop';
    case 'outstanding':
    case 'ledger':
    case 'documents':
    case 'account':
      return tab;
    default:
      return null;
  }
}
