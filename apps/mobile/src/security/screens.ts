import type { CaptureScreen } from '@mygronext/shared';
import type { Tab, YouPage } from '../account/model';
import type { ShopRoute } from '../shop/model';

/**
 * Which open screen is protected (Rulings 220, 233), or null: Home (account figures and priced
 * rails), every Shop screen, Outstanding, Documents and Account (the outstanding total, cheques
 * in hand, recent invoices). Security review L2: Notifications are protected too, under the
 * name 'home' (they open over Home). Report a problem (under Account) is not. Plan 13 (Ruling 264): an open ordering
 * screen (cart, review, the WhatsApp code, sent, the orders and an order) is always protected,
 * under its own name, whatever tab it opened over. Ruling 348: the Cart tab is the cart screen;
 * Outstanding and Documents (pages over the You tab) keep their own names.
 */
export function protectedScreenFor(
  tab: Tab | YouPage,
  overlay: 'notifications' | 'report' | null,
  shopTop: ShopRoute['name'] | undefined,
  orderScreen: CaptureScreen | null = null,
): CaptureScreen | null {
  if (orderScreen !== null) return orderScreen;
  if (overlay === 'notifications') return 'home';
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
    case 'cart':
      return 'cart';
    case 'outstanding':
    case 'documents':
    case 'account':
    case 'wishlist':
      return tab;
    // Schemes (owner 04-12-2026): earned amounts are money; kept under the You page's name.
    case 'schemes':
      return 'account';
    // Ruling 401: Letters are not blocked: a dealer may keep and pass on a brand's letter (the
    // page itself offers Share), and a letter carries no account figure.
    case 'letters':
      return null;
    default:
      return null;
  }
}
