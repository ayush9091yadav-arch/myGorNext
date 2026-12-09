// Every screen and state a brand login can reach. Made-up data only.
// brand1: one brand (Kelvix). brand2: two brands (Brivex, Elmstrad). brand3: a brand with no products yet.
const err = (code, message, status = 400) => [{ error: { code, message, requestId: 'x' } }, status, 'POST'];
const otpOk = [/\/v1\/auth\/otp\/request/, { resendAfterSeconds: 60, codeLength: 6, flowToken: 'x' }, 200, 'POST'];
const PRIV = { version: 'pilot-2', en: 'We hold your name, mobile number, email, role, and device and login records.\n\nWe use them to let you sign in to myGroNext. Login codes and alerts are part of the service.\n\nWe keep login codes for 24 hours and device records for 90 days after last use.', dataContact: 'privacy@example.invalid' };
const toCode = async (h) => { await h.go(12000); await h.label('Mobile number'); await h.type('9876500011'); await h.text('Get code', { wait: 3500 }); };
const typeCode = async (h) => { await h.p.keyboard.type('123456'); await h.w(3500); };
const CAT = /\/v1\/catalogue\/(products|brands|offers)/;
// the second API runs with BRAND_VIEW_PRICES=false
const noPrices = async (h) => { await h.p.route(/localhost:3398\/v1\//, (r) => r.continue({ url: r.request().url().replace(':3398', ':3400') })); };
const shop = async (h) => { await h.go(9000); await h.role('tab', 'Shop'); };
const you = async (h) => { await h.go(9000); await h.role('tab', 'You'); };
const list = async (h) => { await shop(h); await h.label('Air Conditioners, 7 products'); await h.w(2500); };
const product = async (h, name = 'Split AC 1.5 Ton 3 Star Inverter') => { await list(h); await h.text(name, { nth: 0 }); await h.w(3000); };
const IPAD = { width: 820, height: 1180 };
export default [
  // ---- sign in (the same screens a store person sees; a brand login has no store to choose)
  ['01-signin', { signedOut: true }, async (h) => { await h.go(12000); await h.shot('01-signin'); }],
  ['02-signin-code', { signedOut: true, mocks: [otpOk] }, async (h) => { await toCode(h); await h.shot('02-signin-code'); }],
  ['03-signin-code-wrong', { signedOut: true, mocks: [otpOk, [/\/v1\/auth\/otp\/verify/, ...err('otp_wrong', 'That code is not right.')]] }, async (h) => { await toCode(h); await typeCode(h); await h.shot('03-signin-code-wrong'); }],
  ['04-signin-privacy', { signedOut: true, mocks: [otpOk, [/\/v1\/auth\/otp\/verify/, { next: 'privacy', privacy: PRIV }, 200, 'POST']] }, async (h) => { await toCode(h); await typeCode(h); await h.shot('04-signin-privacy'); }],
  ['05-signin-locked', { signedOut: true, mocks: [[/\/v1\/auth\/otp\/request/, ...err('login_locked', 'Too many tries.', 423)]] }, async (h) => { await h.go(12000); await h.label('Mobile number'); await h.type('9876500011'); await h.text('Get code', { wait: 3500 }); await h.shot('05-signin-locked'); }],
  // ---- Home
  ['10-home-one-brand', { who: 'brand1' }, async (h) => { await h.go(9000); await h.shot('10-home-one-brand'); await h.full('10-home-one-brand-full', 5200); }],
  ['11-home-two-brands', { who: 'brand2' }, async (h) => { await h.go(9000); await h.shot('11-home-two-brands'); await h.full('11-home-two-brands-full', 5200); }],
  ['12-home-loading', { who: 'brand1', slow: CAT }, async (h) => { await h.go(6000); await h.shot('12-home-loading'); }],
  ['13-home-error', { who: 'brand1', fail: CAT }, async (h) => { await h.go(9000); await h.shot('13-home-error'); await h.full('13-home-error-full'); }],
  ['14-home-empty', { who: 'brand3' }, async (h) => { await h.go(9000); await h.shot('14-home-empty'); await h.full('14-home-empty-full'); }],
  ['15-home-prices-off', { who: 'brand1' }, async (h) => { await noPrices(h); await h.go(9000); await h.full('15-home-prices-off-full', 5200); }],
  // ---- Shop
  ['20-shop', { who: 'brand2' }, async (h) => { await shop(h); await h.shot('20-shop'); await h.label('IT', { exact: true }); await h.shot('21-shop-category'); await h.label('Brands', { exact: true }); await h.shot('22-shop-brands'); await h.label('Customer offers', { exact: true }); await h.shot('23-shop-offers-menu'); }],
  ['24-shop-one-brand', { who: 'brand1' }, async (h) => { await shop(h); await h.shot('24-shop-one-brand'); }],
  ['25-shop-loading', { who: 'brand1', slow: CAT }, async (h) => { await h.go(5000); await h.role('tab', 'Shop'); await h.shot('25-shop-loading'); }],
  ['26-shop-error', { who: 'brand1', fail: CAT }, async (h) => { await h.go(8000); await h.role('tab', 'Shop'); await h.shot('26-shop-error'); }],
  ['27-shop-empty', { who: 'brand3' }, async (h) => { await shop(h); await h.shot('27-shop-empty'); }],
  // ---- search
  ['30-search', { who: 'brand2' }, async (h) => { await h.go(9000); await h.label('Search products'); await h.shot('30-search-open'); await h.type('lap'); await h.w(1500); await h.shot('31-search-typing'); await h.p.keyboard.press('Enter'); await h.w(3000); await h.shot('32-results'); await h.full('32-results-full', 3600); }],
  ['33-results-none', { who: 'brand1' }, async (h) => { await h.go(9000); await h.label('Search products'); await h.type('zzqqxx', true); await h.w(2500); await h.shot('33-results-none'); }],
  ['34-search-other-brand', { who: 'brand1' }, async (h) => { await h.go(9000); await h.label('Search products'); await h.type('Brivex laptop', true); await h.w(2500); await h.shot('34-search-other-brand'); }],
  // ---- product list
  ['35-list', { who: 'brand1' }, async (h) => { await list(h); await h.shot('35-list'); await h.full('35-list-full', 3600); await h.label('Filters'); await h.shot('36-filters'); }],
  ['37-sort', { who: 'brand1' }, async (h) => { await list(h); await h.label('Sort by'); await h.shot('37-sort'); }],
  ['38-list-prices-off', { who: 'brand1' }, async (h) => { await noPrices(h); await list(h); await h.shot('38-list-prices-off'); await h.label('Filters'); await h.shot('39-filters-prices-off'); }],
  // ---- product page
  ['40-product', { who: 'brand1' }, async (h) => { await product(h); await h.shot('40-product'); await h.full('40-product-full', 7000); }],
  ['41-product-price-on-request', { who: 'brand1' }, async (h) => { await h.go(9000); await h.label('Search products'); await h.type('KX-WA137N', true); await h.w(2500); await h.shot('41a-list-price-on-request'); await h.text('Washing Machine 9kg Top Load', { nth: 0 }); await h.w(3000); await h.shot('41-product-price-on-request'); await h.full('41-product-price-on-request-full', 7000); }],
  ['42-product-prices-off', { who: 'brand1' }, async (h) => { await noPrices(h); await product(h); await h.shot('42-product-prices-off'); await h.full('42-product-prices-off-full', 7000); }],
  ['43-product-offers', { who: 'brand1' }, async (h) => { await h.go(9000); await h.label('Search products'); await h.type('KX-AC264N', true); await h.w(2500); await h.text('Split AC 1.5 Ton 5 Star Inverter', { nth: 0 }); await h.w(3000); await h.text('Offers for your customer').catch(() => h.text('Customer offers (', { nth: 0 })); await h.w(1500); await h.full('43-product-new-with-offer-full', 7000); }],
  // ---- brand store and offers
  ['50-brand-store', { who: 'brand1' }, async (h) => { await shop(h); await h.label('Brands', { exact: true }); await h.label('Kelvix, 25 products'); await h.w(3000); await h.shot('50-brand-store'); await h.full('50-brand-store-full', 7000); }],
  ['51-offers', { who: 'brand1' }, async (h) => { await shop(h); await h.label('Customer offers', { exact: true }); await h.text('All customer offers'); await h.w(2500); await h.shot('51-offers'); await h.full('51-offers-full', 3600); await h.text('No-cost EMI', { nth: 0 }); await h.w(3000); await h.shot('52-offer'); await h.full('52-offer-full', 5000); await h.labels(); }],
  ['55-explain', { who: 'brand1' }, async (h) => { await shop(h); await h.label('Customer offers', { exact: true }); await h.text('All customer offers'); await h.w(2500); await h.text('No-cost EMI', { nth: 0 }); await h.w(3000); try { await h.text('Explain to customer'); await h.w(3000); } catch { console.log('  no Explain to customer link'); } await h.shot('55-offer-explain'); await h.labels(); }],
  ['53-offers-two-brands', { who: 'brand2' }, async (h) => { await shop(h); await h.label('Customer offers', { exact: true }); await h.text('All customer offers'); await h.w(2500); await h.full('53-offers-two-brands-full', 3600); }],
  ['54-offers-empty', { who: 'brand3' }, async (h) => { await h.go(9000); await h.label('Customer offers', { exact: true }); await h.w(2500); await h.shot('54-offers-empty'); }],
  // ---- You
  ['60-you-one-brand', { who: 'brand1' }, async (h) => { await you(h); await h.shot('60-you-one-brand'); await h.full('60-you-one-brand-full'); }],
  ['61-you-two-brands', { who: 'brand2' }, async (h) => { await you(h); await h.shot('61-you-two-brands'); await h.full('61-you-two-brands-full'); }],
  ['62-you-prices-off', { who: 'brand1' }, async (h) => { await noPrices(h); await you(h); await h.shot('62-you-prices-off'); }],
  ['63-you-logout-failed', { who: 'brand1', fail: /\/v1\/auth\/logout/ }, async (h) => { await you(h); await h.text('Log out', { exact: true }); await h.w(2500); await h.shot('63-you-logout-failed'); await h.labels(); }],
  ['64-you-empty', { who: 'brand3' }, async (h) => { await you(h); await h.shot('64-you-empty'); }],
  // ---- whole-app states
  ['90-offline', { who: 'brand1' }, async (h) => { await h.go(9000); await h.ctx.setOffline(true); await h.role('tab', 'Shop'); await h.w(2500); await h.role('tab', 'Home'); await h.w(2500); await h.shot('90-offline'); await h.role('tab', 'Shop'); await h.label('Air Conditioners, 7 products'); await h.w(3000); await h.shot('90b-offline-list'); }],
  ['91-update-required', { who: 'brand1', mocks: [[/\/v1\/me$/, { error: { code: 'app_upgrade_required', message: 'Update the app', requestId: 'x' } }, 426]] }, async (h) => { await h.go(7000); await h.shot('91-update-required'); }],
  ['92-busy', { who: 'brand1', mocks: [[/\/v1\/me$/, { error: { code: 'rate_limited', message: 'Busy', requestId: 'x', details: { retryAfterSeconds: 30 } } }, 429]] }, async (h) => { await h.go(7000); await h.shot('92-busy'); }],
  ['93-cannot-reach', { who: 'brand1', fail: /\/v1\/me$/ }, async (h) => { await h.go(7000); await h.shot('93-cannot-reach'); }],
  // ---- iPad width: one full-width page
  ['T1', { who: 'brand2', ...IPAD }, async (h) => { await h.go(9000); await h.shot('T10-ipad-home'); await h.role('tab', 'Shop'); await h.w(1500); await h.shot('T20-ipad-shop'); await h.role('tab', 'You'); await h.w(1500); await h.shot('T60-ipad-you'); }],
  ['T2', { who: 'brand1', ...IPAD }, async (h) => { await list(h); await h.shot('T35-ipad-list'); await h.text('Split AC 1.5 Ton 3 Star Inverter', { nth: 0 }); await h.w(3000); await h.shot('T40-ipad-product'); }],
  ['T3', { who: 'brand1', ...IPAD }, async (h) => { await h.go(9000); await h.label('Search products'); await h.shot('T30-ipad-search'); await h.role('tab', 'Shop').catch(() => {}); }],
  ['T4', { who: 'brand1', ...IPAD }, async (h) => { await shop(h); await h.label('Brands', { exact: true }); await h.label('Kelvix, 25 products'); await h.w(3000); await h.shot('T50-ipad-brand-store'); }],
  ['T5', { width: 1180, height: 820, signedOut: true }, async (h) => { await h.go(12000); await h.shot('T01-ipad-signin'); }],
  // ---- store logins, as a check that nothing of a store's changed (must be the same picture before and after)
  ['S1', { who: 'owner' }, async (h) => { await h.go(11000); await h.full('S10-store-home-full', 5200); await h.role('tab', 'Shop'); await h.shot('S20-store-shop'); await h.role('tab', 'You'); await h.w(3000); await h.full('S60-store-you-full', 5200); }],
  ['S2', { who: 'owner' }, async (h) => { await h.go(9000); await h.label('Search products'); await h.shot('S30-store-search'); await h.type('KX-AC', true); await h.w(3000); await h.shot('S32-store-results'); await h.text('Split AC 1.5 Ton 3 Star Inverter', { nth: 0 }); await h.w(3000); await h.full('S40-store-product-full', 7000); }],
  ['S3', { who: 'viewer' }, async (h) => { await h.go(11000); await h.full('S80-viewer-home-full', 5200); await h.role('tab', 'You'); await h.w(3000); await h.full('S81-viewer-you-full', 5200); }],
];
