import type { CaptureScreen } from '@mygronext/shared';
import type { Tab } from '../account/model';
import type { ShopRoute } from '../shop/model';

/**
 * Which open screen is protected (Ruling 220), or null: Home (account figures and priced rails),
 * every Shop screen, Outstanding, Ledger and Documents. Notifications (under Home), Account and
 * Report a problem are not.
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
      return tab;
    default:
      return null;
  }
}
