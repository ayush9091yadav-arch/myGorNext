import { randomUUID } from 'node:crypto';
import type { Role } from '@mygronext/shared';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { listRoutes } from '../src/app.js';
import { makeApp, ORIGIN } from './helpers.js';
import { CHROME_UA, loginAs, Seeder } from './helpers/session.js';

/**
 * Ruling 266 (plan 13): who may pass the guard on every route, pinned. A route's cell is
 * `public` (no session needed), or the roles the guard lets through (a refused role gets 403
 * `forbidden`, no session gets 401). Every route that existed before plan 13 is listed with the
 * access it had at e6c0625; plan 13 adds only the ordering routes, for owner and purchaser.
 * A change to any cell is a change of who sees what, and needs a reviewed edit here.
 * Ruling 399 removed the two ledger routes: they now answer 404 to everyone (pinned below).
 */
type Cell = 'public' | readonly Role[];
const ALL: readonly Role[] = ['owner', 'accounts', 'purchaser', 'viewer'];
const PRICE: readonly Role[] = ['owner', 'purchaser'];

const BEFORE_PLAN_13: Readonly<Record<string, Cell>> = {
  'DELETE /v1/me/devices/:id': ALL,
  'GET /v1/account/outstanding': ALL,
  'GET /v1/account/summary': ALL,
  'GET /v1/catalogue/home': ALL,
  'GET /v1/catalogue/offers': ALL,
  'GET /v1/catalogue/offers/:id': ALL,
  'GET /v1/catalogue/photos/:id': ALL,
  'GET /v1/catalogue/products': ALL,
  'GET /v1/catalogue/products/:id': ALL,
  // Ruling 415 (added 23-11-2026): similar products, every role (prices per role).
  'GET /v1/catalogue/products/:id/similar': ALL,
  'GET /v1/deliveries': ALL,
  'GET /v1/documents': ALL,
  'GET /v1/documents/:id/pdf': ['owner', 'accounts', 'purchaser'],
  // Ruling 346: a document's lines and totals, the PDF's roles (added 23-11-2026).
  'GET /v1/documents/:id': ['owner', 'accounts', 'purchaser'],
  'GET /v1/documents/summary': ALL,
  'GET /v1/health': 'public',
  'GET /v1/home/credit': ALL,
  'GET /v1/issues': ALL,
  // Ruling 399 (owner 23-11-2026): GET /v1/ledger and /v1/ledger/pdf (owner, accounts) removed.
  'GET /v1/me': ALL,
  'GET /v1/me/devices': ALL,
  'GET /v1/notifications': ALL,
  'GET /v1/notifications/count': ALL,
  'GET /v1/notifications/prefs': ALL,
  'GET /v1/public/contact': 'public',
  'GET /v1/public/login-slides': 'public',
  'GET /v1/ready': 'public',
  'GET /v1/team': ALL,
  'POST /v1/auth/complete': 'public',
  'POST /v1/auth/logout': ALL,
  'POST /v1/auth/otp/request': 'public',
  'POST /v1/auth/otp/verify': 'public',
  // Ruling 398: usage events; every role records only its own (added 23-11-2026).
  'POST /v1/events': ALL,
  'POST /v1/issues': ALL,
  'POST /v1/me/devices/:id/ack': ALL,
  'POST /v1/me/devices/:id/seen': ALL,
  'POST /v1/me/firm': ALL,
  'POST /v1/me/logout-all': ALL,
  'POST /v1/me/screen-capture': ALL,
  'POST /v1/notifications/read': ALL,
  'PUT /v1/notifications/prefs': ALL,
};

/** Plan 13 (Rulings 241, 266): the only new routes; Owner and Purchaser only. */
const PLAN_13: Readonly<Record<string, Cell>> = {
  'DELETE /v1/cart/lines/:id': PRICE,
  'GET /v1/cart': PRICE,
  'GET /v1/orders': PRICE,
  'GET /v1/orders/:id': PRICE,
  'GET /v1/orders/ship-to': PRICE,
  // Ruling 402: the pickup branches, days and slots; Owner and Purchaser only, as ordering.
  'GET /v1/orders/pickup-options': PRICE,
  'PATCH /v1/cart/lines/:id': PRICE,
  'POST /v1/cart/buy-again': PRICE,
  'POST /v1/cart/lines': PRICE,
  'POST /v1/orders': PRICE,
  'POST /v1/orders/:id/requests': PRICE,
  'POST /v1/orders/review': PRICE,
};

/** Ruling 501: "Delete my account": every role asks for its own login to be deleted. */
const ACCOUNT_DELETION: Readonly<Record<string, Cell>> = {
  'GET /v1/me/account-deletion': ALL,
  'POST /v1/me/account-deletion': ALL,
  'POST /v1/me/account-deletion/cancel': ALL,
  'POST /v1/me/account-deletion/code': ALL,
  'POST /v1/me/account-deletion/seen': ALL,
};

/** Ruling 405: "Help with this order", for the roles that see orders (Owner, Purchaser). */
const ORDER_HELP: Readonly<Record<string, Cell>> = {
  'GET /v1/order-issues': PRICE,
  'GET /v1/orders/:id/issues': PRICE,
  'POST /v1/orders/:id/issues': PRICE,
};

/**
 * Ruling 400 (23-11-2026): the Wish List for every role (each person keeps their own; a role
 * that cannot order keeps one too but has no "Add to cart"), and "Saved for later" under the
 * cart for the cart's roles only. No existing cell changes.
 */
const RULING_400: Readonly<Record<string, Cell>> = {
  'DELETE /v1/cart/saved/:id': PRICE,
  'DELETE /v1/wishlist/:id': ALL,
  'GET /v1/wishlist': ALL,
  'POST /v1/cart/lines/:id/save': PRICE,
  'POST /v1/cart/saved/:id/move': PRICE,
  'POST /v1/wishlist': ALL,
};

/** Ruling 401 (23-11-2026): letters, Owner and Purchaser only (they may carry prices). */
const LETTERS: Readonly<Record<string, Cell>> = {
  'GET /v1/letters': PRICE,
  'GET /v1/letters/:id': PRICE,
  'GET /v1/letters/:id/files/:fileId': PRICE,
};

/**
 * Ruling 411 (decided on the owner's behalf 23-11-2026): the announcement bar for every role
 * (it never carries a price); each person closes it for themselves. No existing cell changes.
 */
const RULING_411: Readonly<Record<string, Cell>> = {
  'GET /v1/announcements/current': ALL,
  'POST /v1/announcements/:id/dismiss': ALL,
};

/** GroNext Schemes: the price roles (the figures are money). */
const SCHEMES: Readonly<Record<string, Cell>> = {
  'GET /v1/schemes': PRICE,
  'GET /v1/schemes/popups': PRICE,
  'POST /v1/schemes/popups/:id/seen': PRICE,
  'POST /v1/schemes/cart-hint': PRICE,
  'GET /v1/schemes/for-item/:code': PRICE,
  'GET /v1/schemes/photos/:id': PRICE,
  'GET /v1/schemes/:code': PRICE,
};

/** Ruling 418 (owner 23-11-2026): brand stores, every role (cards carry a price only for price roles). */
const RULING_418: Readonly<Record<string, Cell>> = {
  'GET /v1/catalogue/brands/:slug': ALL,
};

/** Ruling 423 (owner 24-11-2026): the brands' logos and art, every role (as the photos). */
const RULING_423: Readonly<Record<string, Cell>> = {
  'GET /v1/catalogue/brand-art/:file': ALL,
  'GET /v1/catalogue/hero-art/:code': ALL,
};

/** Review P1 point 39 (Ruling 432): the GST rates the firm was billed, price roles only. */
const RULING_432: Readonly<Record<string, Cell>> = {
  'GET /v1/catalogue/gst-rates': PRICE,
};

/**
 * Ruling 406 (owner 23-11-2026): the person's recent views and search history; every role that
 * browses the catalogue (all four), each person only their own.
 */
const RULING_406: Readonly<Record<string, Cell>> = {
  'DELETE /v1/catalogue/searches': ALL,
  'GET /v1/catalogue/home/recent': ALL,
  'GET /v1/catalogue/home/hero': ALL,
  'GET /v1/catalogue/searches': ALL,
  'POST /v1/catalogue/searches/remove': ALL,
};

/** Plan 15 (Rulings 311-314): push on this device, for every role (each its own device). */
const PLAN_15: Readonly<Record<string, Cell>> = {
  'DELETE /v1/push/subscription': ALL,
  'GET /v1/push/subscription': ALL,
  'POST /v1/push/subscription/sync': ALL,
  'PUT /v1/push/subscription': ALL,
  // Ruling 534: the app's device report, every role.
  'PUT /v1/device-info': ALL,
};

/** Ruling 533: the app's attestation challenge, asked for before any credential exists. */
const RULING_533: Readonly<Record<string, Cell>> = {
  'POST /v1/auth/attest/challenge': 'public',
};

/** Ruling 512: the signed app updates are public and read-only (404 while APP_UPDATES_DIR is unset). */
const RULING_512: Readonly<Record<string, Cell>> = {
  'GET /v1/public/app-updates/assets/:hash': 'public',
  'GET /v1/public/app-updates/manifest': 'public',
};

let app: NestFastifyApplication;
let seed: Seeder;
let firm: string;
const persons = new Map<Role, string>();

function call(method: string, url: string, cred: string | null) {
  const headers: Record<string, string> = { 'user-agent': CHROME_UA };
  if (cred !== null) headers['cookie'] = cred;
  if (method !== 'GET') {
    headers['x-portal-csrf'] = '1';
    headers['origin'] = ORIGIN;
  }
  return app.inject({
    method: method as 'GET',
    url: url.replace(/:id\b/g, randomUUID()),
    headers,
    ...(method !== 'GET' && method !== 'DELETE' && { payload: {} }),
  });
}

/** Who passes the guard on one route, as observed. */
async function observe(route: string): Promise<Cell> {
  const [method = '', url = ''] = route.split(' ');
  const anon = await call(method, url, null);
  // The guard's 401 always clears the cookie; a public route's own 401 (a login step) does not.
  const guarded =
    anon.statusCode === 401 && String(anon.headers['set-cookie'] ?? '').includes('Max-Age=0');
  if (!guarded) return 'public';
  const passed: Role[] = [];
  for (const role of ALL) {
    // A fresh session per call: logout, logout-all and the firm switch end the one they get.
    const cred = await loginAs(app, {
      personId: persons.get(role) ?? '',
      firmId: firm,
      role,
      kind: 'pc',
    });
    const res = await call(method, url, cred);
    expect(res.statusCode, `${role} ${route}`).not.toBe(401);
    const refused =
      res.statusCode === 403 &&
      (res.json() as { error?: { code?: string } }).error?.code === 'forbidden';
    if (!refused) passed.push(role);
  }
  return passed;
}

beforeAll(async () => {
  seed = await Seeder.open();
  app = await makeApp({ ORDERING_ENABLED: 'true' });
  firm = await seed.firm();
  for (const role of ALL) {
    const p = await seed.person();
    await seed.membership(p, firm, role);
    persons.set(role, p);
  }
});
afterAll(async () => {
  await app.close();
  await seed.close();
});

describe('access matrix (Ruling 266)', () => {
  it('the route set is exactly the routes before plan 13 plus the plan 13, plan 15, Ruling 512, Ruling 400, letters, Ruling 411, Ruling 406, Ruling 418, Ruling 423, Ruling 432, order help and account deletion routes', () => {
    expect(listRoutes(app)).toEqual(
      Object.keys({
        ...BEFORE_PLAN_13,
        ...PLAN_13,
        ...RULING_400,
        ...LETTERS,
        ...RULING_411,
        ...ORDER_HELP,
        ...ACCOUNT_DELETION,
        ...RULING_418,
        ...SCHEMES,
        ...RULING_423,
        ...RULING_432,
        ...RULING_406,
        ...PLAN_15,
        ...RULING_512,
        ...RULING_533,
      }).sort(),
    );
  });

  it("Ruling 501: the account deletion routes are every role's", async () => {
    for (const [route, want] of Object.entries(ACCOUNT_DELETION))
      expect(await observe(route), route).toEqual(want);
  });

  it("Ruling 418: a brand store is every role's", async () => {
    for (const [route, want] of Object.entries(RULING_418))
      expect(await observe(route), route).toEqual(want);
  });

  it("Ruling 423: brand art is every role's", async () => {
    for (const [route, want] of Object.entries(RULING_423))
      expect(await observe(route), route).toEqual(want);
  });

  it('Ruling 432: the GST rates are Owner and Purchaser only', async () => {
    for (const [route, want] of Object.entries(RULING_432))
      expect(await observe(route), route).toEqual(want);
  });

  it('Ruling 401: the letters routes are Owner and Purchaser only', async () => {
    for (const [route, want] of Object.entries(LETTERS))
      expect(await observe(route), route).toEqual(want);
  });

  it('Ruling 406: recent views and search history are open to every role', async () => {
    for (const [route, want] of Object.entries(RULING_406)) {
      expect(want, route).toEqual(ALL);
      expect(await observe(route), route).toEqual(want);
    }
  });

  it('every route before plan 13 keeps exactly its access', async () => {
    for (const [route, want] of Object.entries(BEFORE_PLAN_13))
      expect(await observe(route), route).toEqual(want);
  });

  it('Ruling 399: the ledger routes are gone; 404 for every role and with no session', async () => {
    const urls = [
      '/v1/ledger',
      '/v1/ledger?from=2026-04-01&to=2026-11-22',
      '/v1/ledger/pdf',
      '/v1/ledger/pdf?from=2026-04-01&to=2026-11-22',
    ];
    for (const url of urls) {
      expect((await call('GET', url, null)).statusCode, `anon ${url}`).toBe(404);
      for (const role of ALL) {
        const cred = await loginAs(app, {
          personId: persons.get(role) ?? '',
          firmId: firm,
          role,
          kind: 'pc',
        });
        const res = await call('GET', url, cred);
        expect(res.statusCode, `${role} ${url}`).toBe(404);
        expect(res.body, `${role} ${url}`).not.toMatch(/opening|closing|balance|lines/i);
      }
    }
    expect(listRoutes(app).filter((r) => r.includes('ledger'))).toEqual([]);
  });

  it('the plan 15 push routes pass the guard for every role', async () => {
    for (const [route, want] of Object.entries(PLAN_15))
      expect(await observe(route), route).toEqual(want);
  });

  it('Ruling 512: the signed app update routes need no session', async () => {
    for (const [route, want] of Object.entries(RULING_512))
      expect(await observe(route), route).toEqual(want);
  });

  it('the plan 13 routes are for owner and purchaser only', async () => {
    for (const [route, want] of Object.entries(PLAN_13)) {
      expect(want, route).toEqual(PRICE);
      expect(await observe(route), route).toEqual(want);
    }
  });

  it('GroNext Schemes: the schemes routes are for owner and purchaser only', async () => {
    for (const [route, want] of Object.entries(SCHEMES)) {
      expect(want, route).toEqual(PRICE);
      expect(await observe(route), route).toEqual(want);
    }
  });

  it('Ruling 405: the order help routes are for owner and purchaser only', async () => {
    for (const [route, want] of Object.entries(ORDER_HELP))
      expect(await observe(route), route).toEqual(want);
  });

  it("Ruling 400: the Wish List is every role's; Saved for later only the cart's roles", async () => {
    for (const [route, want] of Object.entries(RULING_400)) {
      expect(want, route).toEqual(route.includes('/wishlist') ? ALL : PRICE);
      expect(await observe(route), route).toEqual(want);
    }
  });

  it("Ruling 411: the announcement bar is every role's", async () => {
    for (const [route, want] of Object.entries(RULING_411)) {
      expect(want, route).toEqual(ALL);
      expect(await observe(route), route).toEqual(want);
    }
  });
});
