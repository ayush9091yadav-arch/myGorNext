import type { CaptureScreen } from '@mygronext/shared';
import type { Tab } from '../account/model';
import type { ShopRoute } from '../shop/model';

/**
 * Which open screen is protected (Rulings 220, 233), or null: Home (account figures and priced
 * rails), every Shop screen, Outstanding, Ledger, Documents and Account (this year's purchases,
 * recent receipts, cheques in hand). Notifications (under Home; a notice never carries an
 * amount) and Report a problem (under Account) are not.
 */
export function protectedScreenFor(
  tab: Tab,
  overlay: 'notifications' | 'report' | null,
  shopTop: ShopRoute['name'] | undefined,
): CaptureScreen | null {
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
