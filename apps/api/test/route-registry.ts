/**
 * Every API route must be listed here with the exact titles of the tests that
 * prove it (security design section 5). Add an entry with every new route.
 * Titles are matched against `it(...)`/`test(...)` calls in test/**\/*.test.ts.
 */
export type RouteTests =
  { public: true } | { public?: undefined; leakTest: string; roleTest: string };

export const ROUTE_TESTS: Record<string, RouteTests> = {
  'GET /v1/health': { public: true },
  'GET /v1/ready': { public: true },
  'POST /v1/auth/otp/request': { public: true },
  'POST /v1/auth/otp/verify': { public: true },
  'POST /v1/auth/complete': { public: true },
  'POST /v1/auth/attest/challenge': { public: true },
  'GET /v1/public/contact': { public: true },
  'GET /v1/public/login-slides': { public: true },
  // Ruling 512: signed app updates; read-only files, 404 unless APP_UPDATES_DIR is set.
  'GET /v1/public/app-updates/manifest': { public: true },
  'GET /v1/public/app-updates/assets/:hash': { public: true },
  'POST /v1/auth/logout': {
    leakTest: 'two-person leak: logout ends only the caller session',
    roleTest: 'role: every role can log out; no session is 401',
  },
  'GET /v1/me': {
    leakTest: "two-person leak: me never shows another person's devices",
    roleTest: 'role: every role can read me',
  },
  'GET /v1/me/devices': {
    leakTest: "two-person leak: devices never shows another person's devices",
    roleTest: 'role: every role can read devices',
  },
  'DELETE /v1/me/devices/:id': {
    leakTest: "two-person leak: a person cannot delete another person's device",
    roleTest: 'role: every role can delete its own device',
  },
  'POST /v1/me/devices/:id/ack': {
    leakTest: "two-person leak: a person cannot ack another person's device",
    roleTest: 'role: every role can ack its own device',
  },
  'POST /v1/me/devices/:id/seen': {
    leakTest: "two-person leak: a person cannot mark another person's device seen",
    roleTest: 'role: every role can mark its own device seen',
  },
  'POST /v1/me/firm': {
    leakTest: 'two-firm user: switch rotates the session and refuses foreign firms',
    roleTest: 'role: every role can switch to its own other firm',
  },
  'POST /v1/me/logout-all': {
    leakTest: "two-person leak: logout-all ends only the caller's sessions",
    roleTest: 'role: every role can log out all devices',
  },
  // Plan 11 (Ruling 221): the app's screenshot report, written for the session person and firm.
  'POST /v1/me/screen-capture': {
    leakTest: 'two-firm leak: a screenshot is logged for the session person and firm only',
    roleTest: 'role: every role can report a screenshot; a bad body is 400; no session is 401',
  },
  // Ruling 398: the web's and the app's usage events (views), batched; INSERT only.
  'POST /v1/events': {
    leakTest:
      'two-firm leak: an event names only the session firm and person; a foreign subject is dropped',
    roleTest: 'role: every role can send events; a bad body is 400; no session is 401',
  },
  'GET /v1/home/credit': {
    leakTest: 'two-dealer leak: firm A session never sees firm B',
    roleTest: 'viewer can read credit, purchaser cannot read a receipts.view-only probe route',
  },
  'GET /v1/account/summary': {
    leakTest: 'two-dealer leak: summary and outstanding never show firm B',
    roleTest: 'role: every role can read summary and outstanding',
  },
  'GET /v1/account/outstanding': {
    leakTest: 'two-dealer leak: outstanding never shows firm B',
    roleTest: 'role: every role can read outstanding',
  },
  'GET /v1/documents': {
    leakTest: 'two-dealer leak: documents never list firm B',
    roleTest: 'role: every role can list documents; owner, accounts and purchaser can download',
  },
  'GET /v1/documents/summary': {
    leakTest: 'two-dealer leak: documents summary counts only the session firm',
    roleTest: 'role: every role can read the documents summary',
  },
  // Plan 4 (Ruling 92): behind DELIVERIES_ENABLED (allowed in the read-only pilot, Ruling 345).
  'GET /v1/deliveries': {
    leakTest: 'two-dealer leak: deliveries never show firm B',
    roleTest: 'role: every role can read deliveries',
  },
  // Ruling 346: one document's lines and totals, the PDF's roles.
  'GET /v1/documents/:id': {
    leakTest: "two-dealer leak: firm A cannot read firm B's document detail by id",
    roleTest: 'role: viewer cannot read a document detail; owner, accounts and purchaser can',
  },
  'GET /v1/documents/:id/pdf': {
    leakTest: "two-dealer leak: firm A cannot fetch firm B's PDF by id",
    roleTest: 'role: viewer lists documents but cannot download a PDF',
  },
  // Plan 6. The catalogue itself is the same for every partner; the per-firm data are the
  // bought-before rail and the price-view log (dealer.price_view), which the leak tests cover.
  'GET /v1/catalogue/home': {
    leakTest: 'two-dealer leak: bought before never shows firm B',
    roleTest: 'role: every role can browse the catalogue',
  },
  // Ruling 406: the person's recent views ("Your recently viewed items", "Keep shopping for")
  // and search history with Trending (words only).
  'GET /v1/catalogue/home/recent': {
    leakTest: "two-person leak: recent views never show a colleague's or another firm's",
    roleTest: 'role: every role reads its recent views; only price roles get a price',
  },
  // Ruling 419: the Home banners (the same for every firm but for the audience) and "Offers for
  // you" (a brand the firm buys first; a price for price roles only).
  'GET /v1/catalogue/home/hero': {
    leakTest: "two-dealer leak: offers for you never follows firm B's purchases",
    roleTest: 'role: every role reads the banners; only price roles get a price',
  },
  'GET /v1/catalogue/searches': {
    leakTest:
      "two-person leak: search history never shows a colleague's or another firm's searches",
    roleTest: 'role: every role reads its own search history',
  },
  'POST /v1/catalogue/searches/remove': {
    leakTest: "two-person leak: removing a search never touches a colleague's history",
    roleTest: 'role: every role removes one of its own searches; a bad body is 400',
  },
  'DELETE /v1/catalogue/searches': {
    leakTest: "two-person leak: clear all never touches a colleague's history",
    roleTest: 'role: every role clears its own search history',
  },
  'GET /v1/catalogue/products': {
    leakTest: 'two-dealer leak: price views are logged for the session firm only',
    roleTest: 'role: accounts and viewer never receive a price',
  },
  'GET /v1/catalogue/products/:id': {
    leakTest: 'two-dealer leak: a product page records the price view for the session firm only',
    roleTest: 'role: only owner and purchaser get a price on the product page',
  },
  // Review P1 point 39: the GST rate on the firm's latest invoice of each product (price roles).
  'GET /v1/catalogue/gst-rates': {
    leakTest: "two-dealer leak: GST rates come from the session firm's own invoices only",
    roleTest: 'role: only owner and purchaser may ask for GST rates',
  },
  // Ruling 415: spec-based similar products; the NLC ranks only, prices per role as cards.
  'GET /v1/catalogue/products/:id/similar': {
    leakTest:
      'two-dealer leak: similar products are the same for every firm and log only the session firm',
    roleTest: 'role: every role gets similar products; only owner and purchaser get prices',
  },
  // Ruling 423: the brands' official logos and art, the same for every firm (as the photos).
  'GET /v1/catalogue/brand-art/:file': {
    leakTest: 'two-dealer leak: brand art is the same bytes for every firm and names none',
    roleTest: 'role: every role can load brand art; signed out is 401',
  },
  // Ruling 433: the Home slider's pictures (content.hero_art), the same for every firm.
  'GET /v1/catalogue/hero-art/:code': {
    leakTest: 'two-dealer leak: hero art is the same bytes for every firm and names none',
    roleTest: 'role: every role can load hero art; signed out is 401',
  },
  // Ruling 418: a brand's store, the same for every firm; prices per role as cards.
  'GET /v1/catalogue/brands/:slug': {
    leakTest:
      'two-dealer leak: a brand store is the same for every firm and logs only the session firm',
    roleTest: 'role: every role can open a brand store; signed out is 401',
  },
  // Plan 7. Offers and bundles are the same for every partner and carry no price of their own.
  'GET /v1/catalogue/offers': {
    leakTest: 'two-dealer leak: offers are the same for every firm and name none',
    roleTest: 'role: every role can read offers',
  },
  'GET /v1/catalogue/offers/:id': {
    leakTest: 'two-dealer leak: an offer page is the same for every firm',
    roleTest: 'role: every role can open an offer, which names no price',
  },
  'GET /v1/catalogue/photos/:id': {
    leakTest: 'two-dealer leak: a photo is the same bytes for every firm and names none',
    roleTest: 'role: every role can load a photo',
  },
  // Plan 9. The team card and "Report a problem" are per firm; a report is also per person.
  'GET /v1/team': {
    leakTest: "two-dealer leak: the team card shows only the session firm's contacts",
    roleTest: 'role: every role can read the team card',
  },
  'GET /v1/issues': {
    leakTest: "two-dealer leak: reports list only the caller's own, in the session firm",
    roleTest: 'role: every role can list its reports',
  },
  'POST /v1/issues': {
    leakTest: 'two-dealer leak: a report is filed under the session firm and person only',
    roleTest: 'role: every role can send a report; no session is 401',
  },
  // Plan 10. Notices are per firm, read marks and settings per person.
  // Ruling 401: letters (Owner and Purchaser).
  'GET /v1/letters': {
    leakTest: "two-dealer leak: the letters list shows only the session firm's audience",
    roleTest: 'role: only owner and purchaser can read letters',
  },
  'GET /v1/letters/:id': {
    leakTest: "two-dealer leak: firm A cannot open firm B's letter by id",
    roleTest: 'role: viewer and accounts cannot open a letter',
  },
  'GET /v1/letters/:id/files/:fileId': {
    leakTest: "two-dealer leak: firm A cannot fetch firm B's letter file by id",
    roleTest: 'role: only owner and purchaser can fetch a letter file; a download is a usage event',
  },
  'GET /v1/notifications': {
    leakTest: "two-dealer leak: the list shows only the session firm's notices",
    roleTest: 'role: each role sees only the kinds it may see',
  },
  'GET /v1/notifications/count': {
    leakTest: "two-dealer leak: the count covers only the session firm's notices",
    roleTest: 'role: every role can count its own kinds; no session is 401',
  },
  'POST /v1/notifications/read': {
    leakTest: "two-dealer leak: read marks are the caller's own and stay in the session firm",
    roleTest: 'role: every role can mark read; a bad body is 400; no session is 401',
  },
  // Plan 15 (Rulings 309, 311-314): push on this device.
  'GET /v1/push/subscription': {
    leakTest: "two-person leak: push state never shows another person's device",
    roleTest: 'role: every role can read its push state; off is 404; no session is 401',
  },
  'PUT /v1/push/subscription': {
    leakTest: 'two-person leak: a token registered by a second person leaves the first',
    roleTest: 'role: every role can switch push on; a bad body is 400; off is 404',
  },
  'POST /v1/push/subscription/sync': {
    leakTest:
      "two-person leak: sync never creates a row and never touches another device's other token",
    roleTest: 'role: every role can sync its push state; off is 404',
  },
  'DELETE /v1/push/subscription': {
    leakTest: "two-person leak: switching push off removes only the caller's device row",
    roleTest: 'role: every role can switch push off; off is 404',
  },
  // Push reach (owner 08-12-2026): what the app says about its build and notification state.
  'PUT /v1/device-info': {
    leakTest: "two-person leak: a device report is stored for the caller's own device only",
    roleTest: 'role: every role can report its device; a bad body or a web session is 400',
  },
  'GET /v1/notifications/prefs': {
    leakTest:
      'two-dealer leak: settings are per person and answer 404 while message alerts are off',
    roleTest: 'role: each role reads only the groups it may have',
  },
  'PUT /v1/notifications/prefs': {
    leakTest:
      'two-dealer leak: a save changes only the caller in the session firm; 404 in the pilot',
    roleTest: 'role: each role sets only the groups it may have, for itself',
  },
  // Plan 13 (Rulings 241-266): the cart and order requests, Owner and Purchaser only, 404 while
  // ORDERING_ENABLED is false. The cart is per person in the session firm; orders per firm.
  'GET /v1/cart': {
    leakTest: "two-dealer leak: the cart is the caller's own in the session firm",
    roleTest: 'role: only owner and purchaser have a cart',
  },
  'POST /v1/cart/lines': {
    leakTest: 'two-dealer leak: an add lands in the caller cart of the session firm only',
    roleTest: 'role: only owner and purchaser can add to the cart',
  },
  'PATCH /v1/cart/lines/:id': {
    leakTest: "two-dealer leak: a line of another firm's or person's cart is not found",
    roleTest: 'role: only owner and purchaser can change a cart line',
  },
  'DELETE /v1/cart/lines/:id': {
    leakTest: "two-dealer leak: another firm's or person's cart line cannot be removed",
    roleTest: 'role: only owner and purchaser can remove a cart line',
  },
  'POST /v1/cart/buy-again': {
    leakTest: "two-dealer leak: buy again never reads another firm's order",
    roleTest: 'role: only owner and purchaser can buy again',
  },
  // Ruling 400: "Saved for later" under the cart (Owner and Purchaser, 404 while ordering is
  // off); per person in the session firm, as the cart.
  'POST /v1/cart/lines/:id/save': {
    leakTest: "two-dealer leak: another firm's or person's cart line cannot be saved for later",
    roleTest: 'role: only owner and purchaser can save for later',
  },
  'POST /v1/cart/saved/:id/move': {
    leakTest: "two-dealer leak: another firm's or person's saved line cannot be moved to the cart",
    roleTest: 'role: only owner and purchaser can move a saved line to the cart',
  },
  'DELETE /v1/cart/saved/:id': {
    leakTest: "two-dealer leak: another firm's or person's saved line cannot be deleted",
    roleTest: 'role: only owner and purchaser can delete a saved line',
  },
  // Ruling 400: the Wish List, every role (catalogue.view), per person in the session firm.
  'GET /v1/wishlist': {
    leakTest: "two-dealer leak: the Wish List is the caller's own in the session firm",
    roleTest: 'role: every role keeps a Wish List; only owner and purchaser get a price',
  },
  'POST /v1/wishlist': {
    leakTest: "two-dealer leak: an add lands on the caller's list in the session firm only",
    roleTest:
      'role: every role can add to its Wish List; a bad body is 400; an unknown product is 404',
  },
  'DELETE /v1/wishlist/:id': {
    leakTest: "two-dealer leak: another firm's or person's Wish List row cannot be removed",
    roleTest: 'role: every role can remove from its own Wish List',
  },
  // Ruling 411: the announcement bar, every role; the × per person in the session firm.
  'GET /v1/announcements/current': {
    leakTest: "two-dealer leak: the announcement bar shows only the session firm's audience",
    roleTest: 'role: every role sees the announcement bar; a link only for a role that may open it',
  },
  'POST /v1/announcements/:id/dismiss': {
    leakTest:
      "two-dealer leak: another firm's announcement cannot be dismissed; a dismissal is the caller's own",
    roleTest: 'role: every role can dismiss an announcement; a bad id is 404',
  },
  // GroNext Schemes (price roles): only the session firm's schemes, progress and pop-ups.
  'GET /v1/schemes': {
    leakTest:
      'two-dealer leak: schemes list shows only the schemes and progress of the session firm',
    roleTest: 'role: only owner and purchaser read schemes; no session is 401',
  },
  'GET /v1/schemes/popups': {
    leakTest:
      'two-dealer leak: pop-ups come from the session firm schemes only and each person has their own record',
    roleTest: 'role: only owner and purchaser get pop-ups',
  },
  'POST /v1/schemes/popups/:id/seen': {
    leakTest:
      "two-dealer leak: another firm's scheme cannot be marked seen and a record is the caller's own",
    roleTest:
      'role: only owner and purchaser mark a pop-up seen; a bad or unknown pop-up id is 404',
  },
  'POST /v1/schemes/cart-hint': {
    leakTest:
      'two-dealer leak: the hint counts the session firm progress and the session person cart only',
    roleTest:
      'role: every price role gets the hint; the cart can be given as lines or read from the stored cart',
  },
  'GET /v1/schemes/for-item/:code': {
    leakTest:
      "two-dealer leak: the product chip lists only the session firm's live schemes for the product",
    roleTest: 'role: only owner and purchaser read the product chip',
  },
  'GET /v1/schemes/photos/:id': {
    leakTest: 'two-dealer leak: another firm gets 404 for the photo and never sees it listed',
    roleTest:
      'role: a viewer (no price access) and no session cannot read a photo; stale schemes hide it',
  },
  'GET /v1/schemes/:code': {
    leakTest: 'two-dealer leak: a scheme detail never shows another firm ledger or progress',
    roleTest: 'role: only owner and purchaser read a scheme detail',
  },
  'GET /v1/orders/ship-to': {
    leakTest: "two-dealer leak: ship-to lists only the session firm's SAP addresses",
    roleTest: 'role: only owner and purchaser read ship-to addresses',
  },
  // Ruling 402: where and when a partner can collect (the same for every firm).
  'GET /v1/orders/pickup-options': {
    leakTest: 'two-dealer leak: pickup options are the same branches and days for every firm',
    roleTest: 'role: only owner and purchaser read pickup options',
  },
  'POST /v1/orders/review': {
    leakTest: "two-dealer leak: a review refuses another firm's ship-to address",
    roleTest: 'role: only owner and purchaser can review an order',
  },
  'POST /v1/orders': {
    leakTest: 'two-dealer leak: an order is placed under the session firm and person only',
    roleTest: 'role: only owner and purchaser can send an order',
  },
  'GET /v1/orders': {
    leakTest: "two-dealer leak: the orders list shows only the session firm's orders",
    roleTest: 'role: only owner and purchaser see orders',
  },
  'GET /v1/orders/:id': {
    leakTest: "two-dealer leak: firm A cannot open firm B's order by id",
    roleTest: 'role: only owner and purchaser open an order',
  },
  'POST /v1/orders/:id/requests': {
    leakTest: "two-dealer leak: a cancel request on another firm's order is not found",
    roleTest: 'role: only owner and purchaser can ask to cancel or change',
  },
  // Ruling 405: "Help with this order" (a Partner Issue in Sales Connect, never an RMA).
  'POST /v1/orders/:id/issues': {
    leakTest: "two-dealer leak: firm B cannot raise help on firm A's order",
    roleTest: 'role: only owner and purchaser can raise help on an order',
  },
  'GET /v1/orders/:id/issues': {
    leakTest: "two-dealer leak: firm B cannot read the help on firm A's order",
    roleTest: "role: only owner and purchaser can read an order's help",
  },
  // Ruling 501: "Delete my account", the session person's own request (every role).
  'GET /v1/me/account-deletion': {
    leakTest: "two-person leak: account deletion state never shows another person's request",
    roleTest: 'role: every role can read its account deletion state',
  },
  'POST /v1/me/account-deletion/code': {
    leakTest: "two-person leak: the deletion code goes to the session person's own number only",
    roleTest: 'role: every role can ask for a deletion code; no session is 401',
  },
  'POST /v1/me/account-deletion': {
    leakTest: 'two-person leak: a deletion request is stored for the session person only',
    roleTest: 'role: every role can request deletion with a fresh code',
  },
  'POST /v1/me/account-deletion/cancel': {
    leakTest: "two-person leak: cancel touches only the session person's deletion request",
    roleTest: 'role: every role can cancel its own deletion request',
  },
  'POST /v1/me/account-deletion/seen': {
    leakTest: "two-person leak: seen marks only the session person's deletion notice",
    roleTest: 'role: every role can mark its deletion notice seen',
  },
  'GET /v1/order-issues': {
    leakTest: "two-dealer leak: my issues lists the session firm's issues only, with their replies",
    roleTest: "role: only owner and purchaser can list the firm's requests for help",
  },
};
