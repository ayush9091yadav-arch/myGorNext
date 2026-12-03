import { describe, expect, it } from 'vitest';
import {
  CATEGORY_OF,
  IN_APP_ONLY_KINDS,
  PUSH_ONLY_KINDS,
  PUSH_ONLY_CATEGORIES,
  NOTIFY_CATEGORY_LABELS,
  MESSAGE_KINDS,
  DEFAULT_ON,
  DEFAULT_QUIET,
  MARKETING_CATEGORIES,
  Me,
  NOTIFICATION_PERMISSION,
  NOTIFICATION_PRICE_BEARING,
  NotificationKind,
  NotificationLink,
  NotificationReadRequest,
  NotificationsResponse,
  NotifyCategory,
  NotifyPrefs,
  PERMISSIONS,
  Role,
  can,
  categoriesFor,
  amountFree,
  emailCopy,
  inQuietHours,
  kindsFor,
  messageParams,
  messageParamsProblem,
  notificationText,
  quietEndsAt,
  waKeyword,
} from '../src/index.js';

const ROLES = Role.options;
const OFF = { deliveries: false };
const ON = { deliveries: true };

describe('order notices (plan 13, Ruling 259)', () => {
  it('order is in-app and push only (no message), for owner and purchaser, and only while ordering is on', () => {
    expect(IN_APP_ONLY_KINDS).toEqual(['order', 'issue', 'letter', 'scheme', 'broadcast']);
    expect(PUSH_ONLY_KINDS).toEqual(['order', 'scheme', 'broadcast']);
    expect(PUSH_ONLY_CATEGORIES).toEqual(['orders', 'schemes', 'announcements']);
    expect(CATEGORY_OF.order).toBe('orders');
    expect(NOTIFY_CATEGORY_LABELS.orders).toBe('Order updates');
    expect(MESSAGE_KINDS).not.toContain('order');
    expect(NOTIFICATION_PERMISSION.order).toBe('orders.view');
    for (const r of ROLES) expect(kindsFor(r, OFF)).not.toContain('order');
    expect(
      ROLES.filter((r) => kindsFor(r, { deliveries: false, ordering: true }).includes('order')),
    ).toEqual(['owner', 'purchaser']);
    // the message groups a person can set are unchanged by ordering (push not offered)
    for (const r of ROLES)
      expect(categoriesFor(r, { deliveries: false, ordering: true })).toEqual(
        categoriesFor(r, OFF),
      );
  });

  it('an order notice names the order and state, never a reason or an amount', () => {
    const t = notificationText({ kind: 'order', orderRef: 'MG-1A2B3C4D', orderState: 'declined' });
    expect(t.title).toBe('Order MG-1A2B3C4D declined by GroNext');
    for (const s of [
      'received',
      'approved',
      'on_hold',
      'part_billed',
      'billed',
      'cancelled',
      'declined',
    ] as const) {
      const x = notificationText({ kind: 'order', orderRef: 'MG-00000000', orderState: s });
      expect(`${x.title} ${x.body}`).not.toMatch(/stock|availab|reason|₹/i);
      expect(amountFree(x.body)).toBe(true);
    }
  });
});

describe('notification kinds and roles (Ruling 188)', () => {
  it('every kind has a category (or is in-app only) and a permission', () => {
    for (const k of NotificationKind.options) {
      if (IN_APP_ONLY_KINDS.includes(k) && !PUSH_ONLY_KINDS.includes(k))
        expect(CATEGORY_OF[k]).toBeNull();
      else expect(NotifyCategory.options).toContain(CATEGORY_OF[k]);
      expect(Object.keys(PERMISSIONS.owner)).toBeDefined();
      expect(NOTIFICATION_PERMISSION[k]).toBeDefined();
    }
  });

  it('a kind that carries a price needs catalogue.price; none carries one today', () => {
    for (const k of NotificationKind.options) {
      if (NOTIFICATION_PRICE_BEARING[k]) expect(NOTIFICATION_PERMISSION[k]).toBe('catalogue.price');
      expect(NOTIFICATION_PRICE_BEARING[k]).toBe(false);
    }
  });

  it('receipts are for owner and accounts only (receipts.view); deliveries only when on', () => {
    expect(kindsFor('owner', OFF)).toEqual([
      'invoice',
      'credit_note',
      'receipt',
      'offer',
      'launch',
      'letter',
      'scheme',
      'broadcast',
    ]);
    expect(kindsFor('accounts', OFF)).toContain('receipt');
    expect(kindsFor('accounts', OFF)).not.toContain('letter');
    expect(kindsFor('purchaser', OFF)).not.toContain('receipt');
    expect(kindsFor('viewer', OFF)).toEqual([
      'invoice',
      'credit_note',
      'offer',
      'launch',
      'broadcast',
    ]);
    expect(kindsFor('viewer', ON)).toEqual(expect.arrayContaining(['dispatched', 'delivered']));
    for (const r of ROLES)
      for (const k of kindsFor(r, ON)) expect(can(r, NOTIFICATION_PERMISSION[k])).toBe(true);
  });

  it('Ruling 399: a receipt links to Outstanding; no notice links to a ledger', () => {
    expect(NotificationLink.safeParse({ page: 'outstanding' }).success).toBe(true);
    expect(NotificationLink.safeParse({ page: 'ledger' }).success).toBe(false);
    expect(NOTIFICATION_PERMISSION.receipt).toBe('receipts.view');
  });

  it('categories per role follow the kinds', () => {
    expect(categoriesFor('owner', OFF)).toEqual(['documents', 'payments', 'offers', 'launches']);
    expect(categoriesFor('purchaser', OFF)).toEqual(['documents', 'offers', 'launches']);
    expect(categoriesFor('viewer', ON)).toEqual(['documents', 'offers', 'launches', 'deliveries']);
  });

  it('offers and launches are marketing and off by default (Ruling 192)', () => {
    expect(MARKETING_CATEGORIES).toEqual(['offers', 'launches']);
    expect(DEFAULT_ON).toEqual(NotifyCategory.options);
    expect(DEFAULT_QUIET).toEqual({ from: '21:00', to: '09:00' });
  });
});

describe('push groups (plan 15, Rulings 316, 317)', () => {
  it('categoriesFor: Order updates only for order roles, only while ordering is on, only while push is offered', () => {
    const ORD = { deliveries: false, ordering: true };
    const both = { messages: true, push: true };
    expect(ROLES.filter((r) => categoriesFor(r, ORD, both).includes('orders'))).toEqual([
      'owner',
      'purchaser',
    ]);
    for (const r of ROLES) {
      // default channels: messages only, so no push-only group
      expect(categoriesFor(r, ORD)).not.toContain('orders');
      expect(categoriesFor(r, ORD, { messages: true, push: false })).not.toContain('orders');
      expect(categoriesFor(r, OFF, both)).not.toContain('orders');
    }
    expect(categoriesFor('owner', ORD, { messages: false, push: true })).toEqual([
      'documents',
      'payments',
      'offers',
      'launches',
      'orders',
      'schemes',
      'announcements',
    ]);
    // the Announcements group (broadcasts) is every role's, while push is offered
    expect(categoriesFor('accounts', ORD, both)).toEqual([
      'documents',
      'payments',
      'offers',
      'launches',
      'announcements',
    ]);
  });

  it('the role map still refuses a price-bearing kind without catalogue.price', () => {
    for (const k of NotificationKind.options) {
      if (NOTIFICATION_PRICE_BEARING[k]) expect(NOTIFICATION_PERMISSION[k]).toBe('catalogue.price');
    }
    expect(NOTIFICATION_PRICE_BEARING.order).toBe(false);
  });

  it('MESSAGE_KINDS has no in-app-only kind (order, issue, letter)', () => {
    expect(MESSAGE_KINDS).not.toContain('order');
    expect(MESSAGE_KINDS).toHaveLength(NotificationKind.options.length - IN_APP_ONLY_KINDS.length);
  });
});

describe('notification text (Rulings 185, 189)', () => {
  it('documents, receipts and deliveries', () => {
    expect(
      notificationText({
        kind: 'invoice',
        docCode: 'IN',
        docNumber: '12345',
        docDate: '2026-11-22',
      }),
    ).toEqual({ title: 'Invoice IN 12345 raised', body: 'Dated 22-11-2026. See it in Documents.' });
    expect(
      notificationText({
        kind: 'credit_note',
        docCode: 'CN',
        docNumber: '678',
        docDate: '2026-11-21',
      }),
    ).toEqual({
      title: 'Credit note CN 678 issued',
      body: 'Dated 21-11-2026. See it in Documents.',
    });
    expect(
      notificationText({
        kind: 'credit_note',
        docCode: 'GR',
        docNumber: '12',
        docDate: '2026-11-21',
      }).title,
    ).toBe('Goods return GR 12 recorded');
    expect(
      notificationText({
        kind: 'receipt',
        docCode: 'RCT',
        docNumber: '456',
        docDate: '2026-11-20',
      }),
    ).toEqual({
      title: 'Payment received: RCT 456',
      body: 'Dated 20-11-2026. Thank you.',
    });
    expect(
      notificationText({
        kind: 'dispatched',
        docCode: 'IN',
        docNumber: '9',
        docDate: '2026-11-20',
      }),
    ).toEqual({ title: 'Invoice IN 9 dispatched', body: 'Dispatched on 20-11-2026.' });
    expect(
      notificationText({ kind: 'delivered', docCode: 'IN', docNumber: '9', docDate: '2026-11-21' }),
    ).toEqual({ title: 'Invoice IN 9 delivered', body: 'Delivered on 21-11-2026.' });
  });

  it('offers and launches use the brand, the approved title or the item name', () => {
    expect(
      notificationText({
        kind: 'offer',
        brand: 'HP',
        name: 'Festive card cashback',
        docDate: '2026-11-30',
      }),
    ).toEqual({
      title: 'New customer offer from HP',
      body: 'Festive card cashback · Valid to 30-11-2026',
    });
    expect(
      notificationText({ kind: 'launch', brand: 'Lenovo', name: 'IdeaPad Slim 3 i5 16GB 512GB' }),
    ).toEqual({ title: 'New launch from Lenovo', body: 'IdeaPad Slim 3 i5 16GB 512GB' });
  });

  it('an offer title that quotes a figure is left out: brand and date only (Ruling 204)', () => {
    for (const name of [
      'Up to ₹5,000 cashback',
      'Rs. 2000 off on cards',
      'Flat 10% back',
      'Ten per cent back',
      'INR two thousand cashback',
      'Diwali 2026 cashback',
      'Save 2 lakh',
    ]) {
      expect(amountFree(name), name).toBe(false);
      expect(
        notificationText({ kind: 'offer', brand: 'HP', name, docDate: '2026-11-30' }),
        name,
      ).toEqual({ title: 'New customer offer from HP', body: 'Valid to 30-11-2026' });
    }
    expect(amountFree('Festive card cashback')).toBe(true);
    expect(
      notificationText({ kind: 'offer', brand: 'HP', name: ' ', docDate: '2026-11-30' }).body,
    ).toBe('Valid to 30-11-2026');
  });

  it('never a price, amount, stock, delivery promise, WhatsApp or dealer word', () => {
    const all = NotificationKind.options.map((kind) =>
      notificationText({
        kind,
        docCode: kind === 'receipt' ? 'RCT' : 'IN',
        docNumber: '1',
        docDate: '2026-11-22',
        brand: 'HP',
        name: 'Laptop',
      }),
    );
    const text = all.map((t) => `${t.title} ${t.body}`).join(' ');
    expect(text).not.toMatch(
      /₹|rs\.?\s|amount|price|stock|available|eta|expected|arriv|soon|whatsapp|dealer/i,
    );
  });
});

describe('message parameters: system values only (Ruling 191, B7)', () => {
  it('a document message is its code + number and a date', () => {
    const p = messageParams({
      kind: 'invoice',
      docCode: 'IN',
      docNumber: '12345',
      docDate: '2026-11-22',
    });
    expect(p).toEqual(['IN 12345', '22-11-2026']);
    expect(messageParamsProblem('invoice', p)).toBeNull();
    expect(
      messageParams({ kind: 'receipt', docCode: 'RCT', docNumber: 'A/12', docDate: '2026-11-22' }),
    ).toEqual(['RCT A/12', '22-11-2026']);
  });

  it('an offer or launch message is a brand and a date', () => {
    expect(messageParams({ kind: 'offer', brand: 'HP', name: 'x', docDate: '2026-11-30' })).toEqual(
      ['HP', '30-11-2026'],
    );
    expect(
      messageParams({ kind: 'launch', brand: 'Lenovo', name: 'x', docDate: '2026-11-22' }),
    ).toEqual(['Lenovo', '22-11-2026']);
  });

  it('refuses amounts, links, prices, serials, phones and free text', () => {
    const bad: [Parameters<typeof messageParamsProblem>[0], string[]][] = [
      ['invoice', ['IN 12345', '22-11-2026', '₹10,000']],
      ['invoice', ['IN 12345']],
      ['invoice', ['IN 12345 ₹500', '22-11-2026']],
      ['invoice', ['https://x.in', '22-11-2026']],
      ['invoice', ['IN 12345', '2026-11-22']],
      ['receipt', ['IN 12345', '22-11-2026']],
      ['offer', ['HP www.hp.com', '22-11-2026']],
      ['offer', ['9825012345', '22-11-2026']],
      ['launch', ['HP <b>', '22-11-2026']],
      ['launch', ['SN 5CD1234XYZ', '22-11-2026']],
    ];
    for (const [k, p] of bad) expect(messageParamsProblem(k, p), p.join('|')).not.toBeNull();
  });

  it('the e-mail copy is the in-app words with no link', () => {
    const m = emailCopy({ kind: 'invoice', docCode: 'IN', docNumber: '1', docDate: '2026-11-22' });
    expect(m.subject).toBe('myGroNext: Invoice IN 1 raised');
    expect(m.text).toBe(
      'Invoice IN 1 raised.\nDated 22-11-2026. See it in Documents.\nOpen the myGroNext app to see it.',
    );
    expect(m.text).not.toMatch(/http|www\./);
  });

  it('the e-mail copy of an offer or a launch names the brand and the date only (Ruling 204)', () => {
    expect(
      emailCopy({
        kind: 'offer',
        brand: 'HP',
        name: 'Festive card cashback',
        docDate: '2026-11-30',
      }),
    ).toEqual({
      subject: 'myGroNext: New customer offer from HP',
      text: 'New customer offer from HP.\nValid to 30-11-2026\nOpen the myGroNext app to see it.',
    });
    expect(
      emailCopy({ kind: 'launch', brand: 'Lenovo', name: 'IdeaPad Slim 3', docDate: '2026-11-22' }),
    ).toEqual({
      subject: 'myGroNext: New launch from Lenovo',
      text: 'New launch from Lenovo.\nOpen the myGroNext app to see it.',
    });
  });
});

describe('quiet hours (Ruling 192)', () => {
  // 21:00-09:00 IST
  const q = DEFAULT_QUIET;
  const ist = (hhmm: string, day = '2026-11-22') => new Date(`${day}T${hhmm}:00+05:30`);

  it('inside across midnight, outside in the day', () => {
    expect(inQuietHours(q, ist('22:30'))).toBe(true);
    expect(inQuietHours(q, ist('03:00'))).toBe(true);
    expect(inQuietHours(q, ist('09:00'))).toBe(false);
    expect(inQuietHours(q, ist('20:59'))).toBe(false);
    expect(inQuietHours(null, ist('03:00'))).toBe(false);
    expect(inQuietHours({ from: '13:00', to: '14:00' }, ist('13:30'))).toBe(true);
  });

  it('a message waits until the quiet hours end (IST)', () => {
    expect(quietEndsAt(q, ist('22:30')).toISOString()).toBe(
      ist('09:00', '2026-11-23').toISOString(),
    );
    expect(quietEndsAt(q, ist('03:00')).toISOString()).toBe(ist('09:00').toISOString());
  });
});

describe('API shapes', () => {
  it('prefs: known categories once, quiet hours as HH:MM or none, never equal ends', () => {
    expect(NotifyPrefs.safeParse({ on: ['documents'], quiet: DEFAULT_QUIET }).success).toBe(true);
    expect(NotifyPrefs.safeParse({ on: [], quiet: null }).success).toBe(true);
    expect(NotifyPrefs.safeParse({ on: ['documents', 'documents'], quiet: null }).success).toBe(
      false,
    );
    expect(NotifyPrefs.safeParse({ on: ['schemes'], quiet: null }).success).toBe(true);
    expect(NotifyPrefs.safeParse({ on: ['bogus'], quiet: null }).success).toBe(false);
    expect(NotifyPrefs.safeParse({ on: [], quiet: { from: '25:00', to: '09:00' } }).success).toBe(
      false,
    );
    expect(NotifyPrefs.safeParse({ on: [], quiet: { from: '09:00', to: '09:00' } }).success).toBe(
      false,
    );
    expect(NotifyPrefs.safeParse({ on: [], quiet: null, extra: 1 }).success).toBe(false);
  });

  it('read: some ids (1-50) or all', () => {
    const id = '00000000-0000-4000-8000-000000000001';
    expect(NotificationReadRequest.safeParse({ ids: [id] }).success).toBe(true);
    expect(NotificationReadRequest.safeParse({ all: true }).success).toBe(true);
    expect(NotificationReadRequest.safeParse({ ids: [] }).success).toBe(false);
    expect(NotificationReadRequest.safeParse({ all: false }).success).toBe(false);
    expect(
      NotificationReadRequest.safeParse({ ids: Array.from({ length: 51 }, () => id) }).success,
    ).toBe(false);
  });

  it('a list item opens a known page', () => {
    const ok = NotificationsResponse.safeParse({
      asOf: '2026-11-22T06:00:00.000Z',
      data: {
        unread: 1,
        items: [
          {
            id: '00000000-0000-4000-8000-000000000001',
            kind: 'invoice',
            title: 't',
            body: 'b',
            at: '2026-11-22T06:00:00.000Z',
            read: false,
            link: { page: 'documents', number: '12345' },
          },
        ],
      },
    });
    expect(ok.success).toBe(true);
  });

  it('me carries features.messages, false when an older server leaves it out', () => {
    const base = {
      displayName: 'A',
      mobileLast4: '1234',
      firm: { id: '00000000-0000-4000-8000-000000000001', name: 'F', code: 'C-0001' },
      role: 'owner',
      firms: [],
      newDevice: null,
    };
    expect(Me.parse({ ...base, features: { deliveries: false } }).features.messages).toBe(false);
    expect(
      Me.parse({ ...base, features: { deliveries: false, messages: true } }).features.messages,
    ).toBe(true);
    // Ruling 314: the push switch is shown only when the server says so
    expect(Me.parse({ ...base, features: { deliveries: false } }).features.push).toBe(false);
    expect(Me.parse({ ...base, features: { deliveries: false, push: true } }).features.push).toBe(
      true,
    );
  });
});

describe('STOP keywords (Ruling 193)', () => {
  it('stop, unsubscribe and the stop-promotions button; start resumes', () => {
    for (const t of ['STOP', 'stop', ' Stop ', 'UNSUBSCRIBE', 'Stop promotions'])
      expect(waKeyword(t)).toBe('stop');
    expect(waKeyword('START')).toBe('start');
    for (const t of ['stop it', 'please stop', 'hello', '', 'STOPPED'])
      expect(waKeyword(t)).toBeNull();
  });
});
