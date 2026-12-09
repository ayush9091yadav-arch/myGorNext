import { describe, expect, it } from 'vitest';
import {
  FAKE_APP_TOKEN_PREFIX,
  FAKE_WEB_PUSH_HOST,
  PUSH_AMOUNTS_WORDS,
  PUSH_BODY_MAX,
  PUSH_CHANNELS,
  CATEGORY_OF,
  NotifyPrefs,
  canSeePushAmount,
  hasPushAmountKind,
  PUSH_TITLE_MAX,
  PushData,
  PushStateResponse,
  PushSubscriptionBody,
  PushSyncBody,
  SCHEME_PUSH_GENERIC_BODY,
  channelOf,
  pushText,
  pushTextProblem,
  pushTokenOf,
  webPushEndpointProblem,
  type NotificationFields,
} from '../src/index.js';

const DATE = '2026-11-20';
const SAMPLES: Record<string, { f: NotificationFields; title: string; body: string }> = {
  invoice: {
    f: { kind: 'invoice', docCode: 'IN', docNumber: '12345', docDate: DATE },
    title: 'Invoice IN 12345 raised',
    body: 'Dated 20-11-2026. See it in Documents.',
  },
  credit_note: {
    f: { kind: 'credit_note', docCode: 'CN', docNumber: '77', docDate: DATE },
    title: 'Credit note CN 77 issued',
    body: 'Dated 20-11-2026. See it in Documents.',
  },
  receipt: {
    f: { kind: 'receipt', docCode: 'RCT', docNumber: '456', docDate: DATE },
    title: 'Payment received: RCT 456',
    body: 'Dated 20-11-2026. Thank you.',
  },
  offer: {
    f: { kind: 'offer', brand: 'HP', docDate: '2026-11-30', name: 'Festive bundle' },
    title: 'New customer offer from HP',
    body: 'Valid to 30-11-2026',
  },
  launch: {
    f: { kind: 'launch', brand: 'Lenovo', docDate: DATE, name: 'ThinkPad E14 Gen 6' },
    title: 'New launch from Lenovo',
    body: 'Open myGroNext to see it.',
  },
  dispatched: {
    f: { kind: 'dispatched', docCode: 'IN', docNumber: '9', docDate: DATE },
    title: 'Invoice IN 9 dispatched',
    body: 'Dispatched on 20-11-2026.',
  },
  delivered: {
    f: { kind: 'delivered', docCode: 'IN', docNumber: '9', docDate: DATE },
    title: 'Invoice IN 9 delivered',
    body: 'Delivered on 20-11-2026.',
  },
  order: {
    f: { kind: 'order', orderRef: 'MG-1A2B3C4D', orderState: 'approved' },
    title: 'Order MG-1A2B3C4D approved',
    body: 'GroNext approved your order request.',
  },
};

describe('push words (Ruling 318)', () => {
  it('pushText: every kind gives a title and a body within the limits', () => {
    expect(Object.keys(SAMPLES).sort()).toEqual(
      [
        'invoice',
        'credit_note',
        'receipt',
        'offer',
        'launch',
        'dispatched',
        'delivered',
        'order',
      ].sort(),
    );
    for (const s of Object.values(SAMPLES)) {
      const t = pushText(s.f);
      expect(t).toEqual({ title: s.title, body: s.body });
      expect(t.title.length).toBeLessThanOrEqual(PUSH_TITLE_MAX);
      expect(t.body.length).toBeLessThanOrEqual(PUSH_BODY_MAX);
    }
  });

  it('pushText: an offer never carries its title and a launch never its item name', () => {
    const offer = pushText({
      kind: 'offer',
      brand: 'HP',
      docDate: DATE,
      name: 'Up to Rs 5,000 cashback',
    });
    const offerPlain = pushText({ kind: 'offer', brand: 'HP', docDate: DATE, name: 'Festive' });
    const launch = pushText({
      kind: 'launch',
      brand: 'HP',
      docDate: DATE,
      name: 'HP ProBook 440 G11 ₹58,999',
    });
    for (const t of [offer, offerPlain, launch]) {
      const all = `${t.title} ${t.body}`;
      expect(all).not.toContain('cashback');
      expect(all).not.toContain('Festive');
      expect(all).not.toContain('ProBook');
      expect(all).not.toMatch(/₹|\bRs\b|%/);
    }
  });

  it('pushText: no kind\'s words hold a currency sign, "Rs", "%", "outstanding", "balance", "stock"', () => {
    const bad = /₹|\bRs\b|%|outstanding|balance|stock/i;
    for (const s of Object.values(SAMPLES)) {
      const t = pushText(s.f);
      expect(`${t.title} ${t.body}`).not.toMatch(bad);
    }
    for (const st of [
      'received',
      'approved',
      'on_hold',
      'part_billed',
      'billed',
      'cancelled',
      'declined',
    ] as const) {
      const t = pushText({ kind: 'order', orderRef: 'MG-00000000', orderState: st });
      expect(`${t.title} ${t.body}`).not.toMatch(bad);
      expect(pushTextProblem({ kind: 'order', orderRef: 'MG-00000000', orderState: st })).toBe(
        null,
      );
    }
    // a hostile brand is refused before any send
    for (const kind of ['offer', 'launch'] as const)
      expect(pushTextProblem({ kind, brand: 'Rs 500 off', docDate: DATE })).toBe('brand');
  });

  it('pushTextProblem: refuses an order without an MG- reference, an unknown state, a bad date, an over-long brand; passes the eight good samples', () => {
    for (const s of Object.values(SAMPLES)) expect(pushTextProblem(s.f)).toBe(null);
    expect(pushTextProblem({ kind: 'order', orderRef: null, orderState: 'approved' })).toBe(
      'reference',
    );
    expect(
      pushTextProblem({ kind: 'order', orderRef: 'MG-1a2b3c4d', orderState: 'approved' }),
    ).toBe('reference');
    expect(
      pushTextProblem({
        kind: 'order',
        orderRef: 'MG-1A2B3C4D',
        orderState: 'shipped' as unknown as 'approved',
      }),
    ).toBe('state');
    expect(pushTextProblem({ kind: 'order', orderRef: 'MG-1A2B3C4D', orderState: null })).toBe(
      'state',
    );
    expect(
      pushTextProblem({ kind: 'invoice', docCode: 'IN', docNumber: '1', docDate: 'yesterday' }),
    ).toBe('date');
    expect(pushTextProblem({ kind: 'invoice', docCode: 'IN', docNumber: '1', docDate: null })).toBe(
      'date',
    );
    expect(pushTextProblem({ kind: 'offer', brand: 'A'.repeat(41), docDate: DATE })).toBe('brand');
    expect(pushTextProblem({ kind: 'receipt', docCode: 'IN', docNumber: '1', docDate: DATE })).toBe(
      'reference',
    );
  });
});

describe('web push endpoints (Ruling 309)', () => {
  const p = (path = '/abc') => path;
  it('webPushEndpointProblem: accepts the five real hosts; refuses http, a port, a user part, an IP address, localhost, 169.254.169.254, a look-alike (fcm.googleapis.com.evil.example, xnotify.windows.com), over 1000 characters; the fake host only with allowFake', () => {
    for (const u of [
      `https://fcm.googleapis.com/fcm/send${p()}`,
      `https://updates.push.services.mozilla.com/wpush/v2${p()}`,
      `https://web.push.apple.com/QF${p()}`,
      `https://wns2-par02p.notify.windows.com/w/?token=x`,
      `https://api.push.apple.com/x`,
    ])
      expect(webPushEndpointProblem(u, false)).toBe(null);
    expect(webPushEndpointProblem('http://fcm.googleapis.com/x', false)).toBe('scheme');
    expect(webPushEndpointProblem('https://fcm.googleapis.com:8443/x', false)).toBe('port');
    expect(webPushEndpointProblem('https://u:p@fcm.googleapis.com/x', false)).toBe('user');
    expect(webPushEndpointProblem('https://u@fcm.googleapis.com/x', false)).toBe('user');
    expect(webPushEndpointProblem('https://10.0.0.2/x', false)).toBe('host');
    expect(webPushEndpointProblem('https://[::1]/x', false)).toBe('host');
    expect(webPushEndpointProblem('https://localhost/x', false)).toBe('host');
    expect(webPushEndpointProblem('https://169.254.169.254/latest', false)).toBe('host');
    expect(webPushEndpointProblem('https://fcm.googleapis.com.evil.example/x', false)).toBe('host');
    expect(webPushEndpointProblem('https://xnotify.windows.com/x', false)).toBe('host');
    expect(webPushEndpointProblem('https://notify.windows.com/x', false)).toBe('host');
    expect(webPushEndpointProblem('not a url', false)).toBe('url');
    expect(webPushEndpointProblem('https://fcm.googleapis.com\\@evil.example/x', false)).toBe(
      'url',
    );
    expect(webPushEndpointProblem('https://fcm.googleapis.com/x\n', false)).toBe('url');
    expect(webPushEndpointProblem('HTTPS://FCM.googleapis.com/x', false)).toBe(null);
    expect(webPushEndpointProblem(`https://fcm.googleapis.com/${'a'.repeat(1000)}`, false)).toBe(
      'length',
    );
    expect(webPushEndpointProblem(`https://${FAKE_WEB_PUSH_HOST}/abc`, false)).toBe('host');
    expect(webPushEndpointProblem(`https://${FAKE_WEB_PUSH_HOST}/abc`, true)).toBe(null);
  });
});

describe('push shapes', () => {
  const P256 = 'B'.repeat(87);
  const AUTH = 'a'.repeat(22);
  it('PushSubscriptionBody: an Expo token with its platform parses; a web body needs both keys in their exact lengths; unknown fields are refused; PushSyncBody takes { none: true }', () => {
    const fcm = 'dQw4w9WgXcQ:APA91bH' + 'x_-'.repeat(40);
    const apns = 'ab'.repeat(32);
    const app = { platform: 'android', token: fcm };
    expect(PushSubscriptionBody.safeParse(app).success).toBe(true);
    expect(PushSubscriptionBody.safeParse({ platform: 'ios', token: apns }).success).toBe(true);
    // an iPhone token is hex; an FCM token on ios, upper-case hex or an Expo token are refused
    expect(PushSubscriptionBody.safeParse({ platform: 'ios', token: fcm }).success).toBe(false);
    expect(
      PushSubscriptionBody.safeParse({ platform: 'ios', token: apns.toUpperCase() }).success,
    ).toBe(false);
    expect(
      PushSubscriptionBody.safeParse({ platform: 'android', token: 'ExponentPushToken[x]' })
        .success,
    ).toBe(false);
    expect(PushSubscriptionBody.safeParse({ platform: 'ios', token: 'abc' }).success).toBe(false);
    expect(PushSubscriptionBody.safeParse({ ...app, extra: 1 }).success).toBe(false);
    expect(
      PushSubscriptionBody.safeParse({
        platform: 'ios',
        token: FAKE_APP_TOKEN_PREFIX + 'c'.repeat(56),
      }).success,
    ).toBe(true);
    expect(
      PushSubscriptionBody.safeParse({
        platform: 'android',
        token: FAKE_APP_TOKEN_PREFIX + 'c'.repeat(56),
      }).success,
    ).toBe(true);
    const web = {
      platform: 'web',
      endpoint: 'https://fcm.googleapis.com/fcm/send/abc',
      keys: { p256dh: P256, auth: AUTH },
    };
    expect(PushSubscriptionBody.safeParse(web).success).toBe(true);
    expect(PushSubscriptionBody.safeParse({ ...web, keys: { p256dh: P256 } }).success).toBe(false);
    expect(
      PushSubscriptionBody.safeParse({ ...web, keys: { p256dh: P256.slice(1), auth: AUTH } })
        .success,
    ).toBe(false);
    expect(
      PushSubscriptionBody.safeParse({ ...web, keys: { p256dh: P256, auth: `${AUTH}a` } }).success,
    ).toBe(false);
    expect(
      PushSubscriptionBody.safeParse({ ...web, keys: { p256dh: P256, auth: AUTH, x: 1 } }).success,
    ).toBe(false);
    expect(PushSubscriptionBody.safeParse({ ...web, token: 'x' }).success).toBe(false);
    expect(PushSubscriptionBody.safeParse({ platform: 'web', token: app.token }).success).toBe(
      false,
    );
    expect(PushSyncBody.safeParse({ none: true }).success).toBe(true);
    expect(PushSyncBody.safeParse({ none: false }).success).toBe(false);
    expect(PushSyncBody.safeParse(app).success).toBe(true);
    expect(pushTokenOf(PushSubscriptionBody.parse(app))).toBe(app.token);
    expect(pushTokenOf(PushSubscriptionBody.parse(web))).toBe(web.endpoint);
    expect(channelOf('web')).toBe('web');
    expect(channelOf('ios')).toBe('app');
    expect(channelOf('android')).toBe('app');
    expect(
      PushStateResponse.safeParse({ data: { on: true, mode: 'live', vapidPublicKey: null } })
        .success,
    ).toBe(true);
  });

  it('PushData: two uuids and nothing else', () => {
    const n = '6f1c2b8e-1d2a-4c3b-9a8e-0b1c2d3e4f50';
    const firm = '0b1c2d3e-4f50-4c3b-9a8e-6f1c2b8e1d2a';
    expect(PushData.safeParse({ n, firm }).success).toBe(true);
    expect(PushData.safeParse({ n, firm, url: 'https://x' }).success).toBe(false);
    expect(PushData.safeParse({ n: 'x', firm }).success).toBe(false);
    expect(PushData.safeParse({ n }).success).toBe(false);
  });
});

describe('Ruling 457: amounts in a push', () => {
  const inv: NotificationFields = {
    kind: 'invoice',
    docCode: 'IN',
    docNumber: '12345',
    docDate: DATE,
  };
  it('the amount comes first, in Indian grouping, with the rest unchanged', () => {
    expect(pushText({ ...inv, amount: '123456.00' })).toEqual({
      title: 'Invoice IN 12345 raised',
      body: '₹1,23,456.00 · Dated 20-11-2026. See it in Documents.',
    });
    expect(
      pushText({
        kind: 'receipt',
        docCode: 'RCT',
        docNumber: '456',
        docDate: DATE,
        amount: '50000.00',
      }).body,
    ).toBe('₹50,000.00 · Dated 20-11-2026. Thank you.');
    expect(
      pushText({
        kind: 'credit_note',
        docCode: 'GR',
        docNumber: '1',
        docDate: DATE,
        amount: '9.50',
      }).body,
    ).toBe('₹9.50 · Dated 20-11-2026. See it in Documents.');
  });
  it('no amount, null or other kinds: the plain words', () => {
    expect(pushText({ ...inv, amount: null }).body).toBe('Dated 20-11-2026. See it in Documents.');
    expect(
      pushText({ kind: 'dispatched', docCode: 'IN', docNumber: '9', docDate: DATE, amount: '5.00' })
        .body,
    ).toBe('Dispatched on 20-11-2026.');
  });
  it('pushTextProblem accepts only a plain decimal on the three kinds', () => {
    expect(pushTextProblem({ ...inv, amount: '123456.00' })).toBeNull();
    expect(pushTextProblem({ ...inv, amount: '999999999999.99' })).toBeNull();
    for (const bad of [
      '123456',
      '1,234.00',
      '12.5',
      '-5.00',
      '₹5.00',
      '1234567890123.00',
      '5.000',
      '',
    ])
      expect(pushTextProblem({ ...inv, amount: bad })).toBe('amount');
    expect(
      pushTextProblem({
        kind: 'dispatched',
        docCode: 'IN',
        docNumber: '9',
        docDate: DATE,
        amount: '5.00',
      }),
    ).toBe('amount');
    expect(
      pushTextProblem({ kind: 'launch', brand: 'Lenovo', docDate: DATE, amount: '5.00' }),
    ).toBe('amount');
  });
  it('still enforces the length limits with an amount', () => {
    const long = { ...inv, docNumber: 'A'.repeat(20), amount: '999999999999.99' };
    expect(pushTextProblem(long)).toBeNull();
    expect(pushText(long).body.length).toBeLessThanOrEqual(PUSH_BODY_MAX);
  });
  it('who may see which figure: documents.pdf for documents, credit.view for receipts', () => {
    expect(canSeePushAmount('owner', 'invoice')).toBe(true);
    expect(canSeePushAmount('owner', 'receipt')).toBe(true);
    expect(canSeePushAmount('owner', 'dispatched')).toBe(false);
    expect(hasPushAmountKind('owner')).toBe(true);
  });
  it('NotifyPrefs: amounts is optional and boolean', () => {
    expect(NotifyPrefs.safeParse({ on: [], quiet: null }).success).toBe(true);
    expect(NotifyPrefs.safeParse({ on: [], quiet: null, amounts: true }).success).toBe(true);
    expect(NotifyPrefs.safeParse({ on: [], quiet: null, amounts: 'yes' }).success).toBe(false);
    expect(PUSH_AMOUNTS_WORDS.label).toBe('Show amounts in notifications');
  });
});

describe('Ruling 459: Android channels per group', () => {
  it('one channel per group, the right importance, and every pushing kind has one', () => {
    expect(PUSH_CHANNELS.map((c) => c.id).sort()).toEqual([
      'deliveries',
      'documents',
      'launches',
      'offers',
      'orders',
      'payments',
      'schemes',
    ]);
    const imp = Object.fromEntries(PUSH_CHANNELS.map((c) => [c.id, c.importance]));
    expect(imp).toMatchObject({
      documents: 'high',
      payments: 'high',
      deliveries: 'high',
      orders: 'high',
      offers: 'default',
      launches: 'default',
      schemes: 'high',
    });
    for (const k of [
      'invoice',
      'credit_note',
      'receipt',
      'offer',
      'launch',
      'dispatched',
      'delivered',
      'order',
      'scheme',
    ] as const)
      expect(PUSH_CHANNELS.some((c) => c.id === CATEGORY_OF[k])).toBe(true);
    // a broadcast has no group: it pushes on an existing channel (notify-settings.test.ts)
  });
});

describe('push review 09-12 (finding 4): a scheme title on the lock screen', () => {
  const scheme = (name: string): NotificationFields => ({
    kind: 'scheme',
    schemeEvent: 'new',
    name,
  });

  it('a title with no figure is shown as it is', () => {
    expect(pushText(scheme('Festive bonanza for HP laptops'))).toEqual({
      title: 'New scheme for you',
      body: 'Festive bonanza for HP laptops',
    });
    expect(pushTextProblem(scheme('Festive bonanza for HP laptops'))).toBeNull();
  });

  it.each([
    'Buy 10, get Rs 5,000 credit',
    'Up to ₹2,000 back',
    '5% extra on Lenovo',
    'Earn 1 lakh in rewards',
    'Target 25 units',
  ])('a title with a figure (%s) is replaced by the fixed text', (name) => {
    const t = pushText(scheme(name));
    expect(t).toEqual({ title: 'New scheme for you', body: SCHEME_PUSH_GENERIC_BODY });
    expect(t.body).toBe('A scheme update for your store.');
    expect(`${t.title} ${t.body}`).not.toMatch(/\d|₹|%|\brs\b|lakh/i);
    expect(pushTextProblem(scheme(name))).toBeNull();
  });

  it('every scheme event keeps its own fixed title', () => {
    for (const [ev, title] of [
      ['reward', 'Reward reached'],
      ['confirmed', 'Reward confirmed by GroNext'],
      ['ending', 'Scheme ending soon'],
    ] as const)
      expect(pushText({ kind: 'scheme', schemeEvent: ev, name: 'Rs 500 on 5 units' })).toEqual({
        title,
        body: SCHEME_PUSH_GENERIC_BODY,
      });
  });
});
