import { describe, expect, it } from 'vitest';
import {
  BroadcastsFeed,
  NEW_NOTIFICATIONS_MIN_APP_VERSION,
  NOTIFY_SETTING_KINDS,
  NotificationKind,
  SettingsFeed,
  broadcastTextProblem,
  broadcastTypeOf,
  clientReadsNewNotifications,
  broadcastForbiddenKeysIn,
  noticeSettingKey,
  notificationText,
  pushText,
  pushTextProblem,
  CATEGORY_OF,
  GROUPLESS_PUSH_CHANNEL,
  GROUPLESS_PUSH_KINDS,
  NOTIFICATION_PERMISSION,
  PUSH_CHANNELS,
  can,
  wireKindOf,
} from '../src/index.js';

const settings = (o: Record<string, unknown> = {}) => ({
  v: 1,
  generated_at: '2026-12-04T05:55:00Z',
  notification_types: [{ kind: 'invoice', push: true, in_app: true, show_amounts: false }],
  quiet_hours: null,
  ...o,
});
const bcast = (o: Record<string, unknown> = {}) => ({
  id: 'BCN-1',
  title: 'Cut-off today',
  text: 'Orders after 6 PM go next day.',
  opens: null,
  send_at: '2026-12-04T05:00:00Z',
  expires_at: '2026-12-05T05:00:00Z',
  card_codes: ['C00123'],
  ...o,
});

describe('settings feed', () => {
  it('strict; fills the defaults (no quiet hours, a cap of 2, no contact)', () => {
    const s = SettingsFeed.parse(settings());
    expect(s).toMatchObject({ quiet_hours: null, broadcast_daily_cap: 2, contact: null });
    expect(SettingsFeed.safeParse(settings({ extra: 1 })).success).toBe(false);
    expect(
      SettingsFeed.safeParse(
        settings({
          notification_types: [{ kind: 'bogus', push: true, in_app: true, show_amounts: false }],
        }),
      ).success,
    ).toBe(false);
    expect(
      SettingsFeed.safeParse(settings({ notification_types: [{ kind: 'invoice', push: true }] }))
        .success,
    ).toBe(false);
    expect(
      SettingsFeed.safeParse(settings({ quiet_hours: { start: '21:00', end: '09:00' } })).success,
    ).toBe(true);
    expect(
      SettingsFeed.safeParse(settings({ quiet_hours: { start: '21:00', end: '21:00' } })).success,
    ).toBe(false);
    expect(SettingsFeed.safeParse(settings({ broadcast_daily_cap: 0 })).success).toBe(false);
    expect(SettingsFeed.safeParse(settings({ contact: { phone: '1800' } })).success).toBe(true);
  });

  it('every stored notification kind has a settings kind; schemes and broadcasts map by event and type', () => {
    for (const k of NotificationKind.options) {
      const key = noticeSettingKey({ kind: k, schemeEvent: 'new', broadcastType: 'broadcast' });
      expect(NOTIFY_SETTING_KINDS, k).toContain(key);
    }
    expect(NOTIFY_SETTING_KINDS).toEqual(expect.arrayContaining(['scheme_new', 'scheme_ending']));
    expect(noticeSettingKey({ kind: 'scheme', schemeEvent: 'reward' })).toBe('scheme_reward');
    expect(noticeSettingKey({ kind: 'scheme', schemeEvent: 'confirmed' })).toBe(
      'scheme_reward_confirmed',
    );
    expect(noticeSettingKey({ kind: 'scheme', schemeEvent: 'ending' })).toBe('scheme_ending');
    expect(noticeSettingKey({ kind: 'broadcast' })).toBe('broadcast');
    expect(noticeSettingKey({ kind: 'broadcast', broadcastType: 'announcement' })).toBe(
      'announcement',
    );
    expect(noticeSettingKey({ kind: 'broadcast', broadcastType: 'letter' })).toBe('letter');
    expect(noticeSettingKey({ kind: 'credit_note' })).toBe('credit_note');
  });
});

describe('broadcasts feed', () => {
  it('strict; ids with the ann: and let: prefixes are accepted; opens needs a ref except home', () => {
    expect(
      BroadcastsFeed.safeParse({
        v: 1,
        generated_at: '2026-12-04T05:55:00Z',
        broadcasts: [bcast()],
      }).success,
    ).toBe(true);
    for (const id of ['ann:ANN-2026-0007', 'let:LET-2026-0003']) {
      const r = BroadcastsFeed.safeParse({
        v: 1,
        generated_at: '2026-12-04T05:55:00Z',
        broadcasts: [bcast({ id })],
      });
      expect(r.success, id).toBe(true);
    }
    expect(broadcastTypeOf('ann:X')).toBe('announcement');
    expect(broadcastTypeOf('let:X')).toBe('letter');
    expect(broadcastTypeOf('BCN-1')).toBe('broadcast');
    const parse = (o: Record<string, unknown>) =>
      BroadcastsFeed.safeParse({
        v: 1,
        generated_at: '2026-12-04T05:55:00Z',
        broadcasts: [bcast(o)],
      }).success;
    expect(parse({ opens: { kind: 'home', ref: null } })).toBe(true);
    expect(parse({ opens: { kind: 'product', ref: 'I-1' } })).toBe(true);
    expect(parse({ opens: { kind: 'product', ref: null } })).toBe(false);
    expect(parse({ opens: { kind: 'orders', ref: null } })).toBe(false);
    expect(parse({ id: 'has space' })).toBe(false);
    expect(parse({ extra: 1 })).toBe(false);
    expect(parse({ expires_at: '2026-12-03T05:00:00Z' })).toBe(false);
  });

  it('text rules', () => {
    for (const t of [
      'Pay ₹500',
      'Rs. 500 off',
      'https://x.test',
      'a@b.co',
      'Call 9876543210',
      '<b>',
      'NLC changes',
      'Stock is low',
      'credit limit',
      'Dear firm',
      'the portal',
    ])
      expect(broadcastTextProblem(t, 180), t).not.toBeNull();
    expect(broadcastTextProblem('x'.repeat(61), 60)).toBe('long');
    expect(broadcastTextProblem('  ', 60)).toBe('empty');
    for (const t of [
      'Orders after 6 PM go next day.',
      'New scheme: buy 6, get 1 free',
      'Warehouse closed on Sunday',
    ])
      expect(broadcastTextProblem(t, 180), t).toBeNull();
  });

  it('a broadcast notice reads as its title and text; the push cuts the text to 120; every role may have it', () => {
    const f = {
      kind: 'broadcast' as const,
      name: ' Cut-off ',
      body: ' Orders after 6 PM ',
      broadcastType: 'broadcast' as const,
    };
    expect(notificationText(f)).toEqual({ title: 'Cut-off', body: 'Orders after 6 PM' });
    expect(pushTextProblem(f)).toBeNull();
    const long = pushText({ ...f, body: 'x'.repeat(180) });
    expect(long.body).toHaveLength(120);
    expect(pushTextProblem({ ...f, body: 'x'.repeat(180) })).toBeNull();
    expect(pushTextProblem({ ...f, body: ' ' })).toBe('name');
    expect(pushTextProblem({ ...f, broadcastType: null })).toBe('type');
    // no alert group (1.0.1's Alerts list is unchanged); it pushes on an existing Android channel
    expect(CATEGORY_OF.broadcast).toBeNull();
    expect(GROUPLESS_PUSH_KINDS).toEqual(['broadcast']);
    expect(PUSH_CHANNELS.map((c) => c.id)).toContain(GROUPLESS_PUSH_CHANNEL);
    // served as a letter notice (a kind 1.0.1 knows)
    expect(wireKindOf('broadcast')).toBe('letter');
    expect(wireKindOf('broadcast', true)).toBe('broadcast');
    expect(wireKindOf('invoice')).toBe('invoice');
    for (const r of ['owner', 'accounts', 'purchaser', 'viewer'] as const)
      expect(can(r, NOTIFICATION_PERMISSION.broadcast)).toBe(true);
  });

  it('forbidden keys anywhere in the document are named by path; approval fields are not needed', () => {
    expect(broadcastForbiddenKeysIn({ broadcasts: [bcast()] })).toEqual([]);
    expect(
      broadcastForbiddenKeysIn({ broadcasts: [{ ...bcast(), nlc: 1, x: { stock_qty: 2 } }] }),
    ).toEqual(['broadcasts.0.nlc', 'broadcasts.0.x.stock_qty']);
    // a broadcast with no approval field parses (Sales Connect has no approval step)
    const b = bcast();
    expect(Object.keys(b).some((k) => /approv/i.test(k))).toBe(false);
    expect(
      BroadcastsFeed.safeParse({ v: 1, generated_at: '2026-12-04T05:55:00Z', broadcasts: [b] })
        .success,
    ).toBe(true);
  });
});

describe('old-app compatibility gate', () => {
  it('the web (no header) and an app from the next OTA read the new kinds; older apps and unreadable versions do not', () => {
    expect(NEW_NOTIFICATIONS_MIN_APP_VERSION).toBe('1.0.2');
    expect(clientReadsNewNotifications(undefined)).toBe(true);
    expect(clientReadsNewNotifications('1.0.2')).toBe(true);
    expect(clientReadsNewNotifications('1.1.0')).toBe(true);
    expect(clientReadsNewNotifications('1.0.1')).toBe(false);
    expect(clientReadsNewNotifications('0.9.9')).toBe(false);
    expect(clientReadsNewNotifications('garbage')).toBe(false);
  });
});
