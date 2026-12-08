import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// Owner 08-12-2026: the gentle "Turn on notifications" reminder: visibility rules, the 14-day
// snooze and the Home dismissal cap. Pure rules plus the on-phone counters.
const store = new Map<string, string>();
vi.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'W',
  getItemAsync: async (k: string) => store.get(k) ?? null,
  setItemAsync: async (k: string, v: string) => void store.set(k, v),
  deleteItemAsync: async (k: string) => void store.delete(k),
}));

const rem = await import('../src/push/reminder');
const NOW = Date.UTC(2026, 11, 8);
const DAY = 86_400_000;
const me = { brandView: undefined };
const base = {
  surface: 'home' as const,
  push: 'off' as const,
  sessionOk: true,
  state: rem.EMPTY_REMINDER,
  now: NOW,
};

beforeEach(() => store.clear());

describe('reminderVisible', () => {
  it('shows only while the server offers push, the build can do it and the phone is not registered', () => {
    for (const surface of ['home', 'notifications'] as const) {
      expect(rem.reminderVisible({ ...base, surface, push: 'off' })).toBe(true);
      expect(rem.reminderVisible({ ...base, surface, push: 'blocked' })).toBe(true);
      // hidden: push off at the server, or this build cannot do push
      expect(rem.reminderVisible({ ...base, surface, push: 'hidden' })).toBe(false);
      // registered already
      expect(rem.reminderVisible({ ...base, surface, push: 'on' })).toBe(false);
      // not read yet
      expect(rem.reminderVisible({ ...base, surface, push: 'loading' })).toBe(false);
    }
  });

  it('never shows to a session the single session rule refuses: a brand login', () => {
    expect(rem.reminderSessionOk(me)).toBe(true);
    const brand = { brandView: { brands: [{ code: 'HP', name: 'HP', slug: 'hp' }], prices: true } };
    expect(rem.reminderSessionOk(brand)).toBe(false);
    for (const surface of ['home', 'notifications'] as const)
      expect(
        rem.reminderVisible({ ...base, surface, sessionOk: rem.reminderSessionOk(brand) }),
      ).toBe(false);
  });

  it('a brand login never registers push or reports device info, and its home has no reminder', () => {
    const session = readFileSync(join(import.meta.dirname, '../src/session.tsx'), 'utf8');
    expect(session).toMatch(/brandSession\.current = \(me\.brandView \?\? null\) !== null/);
    expect(session).toMatch(/me\.features\.push && !brandSession\.current\) void syncPush\(\)/);
    expect(session.match(/if \(!brandSession\.current\) void reportDeviceInfo\(\)/g)?.length).toBe(
      2,
    );
    const brandHome = readFileSync(join(import.meta.dirname, '../src/brand/BrandHome.tsx'), 'utf8');
    expect(brandHome).not.toMatch(/PushReminder/);
    // The 48-hour "connect" screen and the 401 wipe come before the brand view is chosen.
    const app = readFileSync(join(import.meta.dirname, '../src/App.tsx'), 'utf8');
    expect(app.indexOf("'needs_online'")).toBeLessThan(app.indexOf('<BrandHome'));
  });

  it('Not now hides the surface for 14 days, then it is back', () => {
    const s = rem.reminderDismissed(rem.EMPTY_REMINDER, 'home', NOW);
    expect(s.home).toEqual({ until: NOW + 14 * DAY, count: 1 });
    expect(s.notifications).toEqual({ until: 0, count: 0 });
    expect(rem.reminderVisible({ ...base, state: s, now: NOW + 14 * DAY - 1 })).toBe(false);
    expect(rem.reminderVisible({ ...base, state: s, now: NOW + 14 * DAY })).toBe(true);
    // the other surface is not snoozed by it
    expect(rem.reminderVisible({ ...base, surface: 'notifications', state: s })).toBe(true);
  });

  it('after 3 dismissals the Home card stops; the Notifications banner keeps coming back', () => {
    let s = rem.EMPTY_REMINDER;
    let t = NOW;
    for (let i = 1; i <= 3; i++) {
      s = rem.reminderDismissed(s, 'home', t);
      s = rem.reminderDismissed(s, 'notifications', t);
      t += 15 * DAY;
      expect(rem.reminderVisible({ ...base, state: s, now: t }), `home after ${i}`).toBe(i < 3);
      expect(rem.reminderVisible({ ...base, surface: 'notifications', state: s, now: t })).toBe(
        true,
      );
    }
    expect(s.home.count).toBe(3);
    // a long time later the Home card is still gone
    expect(rem.reminderVisible({ ...base, state: s, now: t + 400 * DAY })).toBe(false);
  });
});

describe('the counters on the phone', () => {
  it('dismissReminder stores and reads back, each surface on its own', async () => {
    expect(await rem.loadReminderState()).toEqual(rem.EMPTY_REMINDER);
    await rem.dismissReminder('home', NOW);
    await rem.dismissReminder('home', NOW + 15 * DAY);
    const s = await rem.dismissReminder('notifications', NOW);
    expect(s.home.count).toBe(2);
    expect(await rem.loadReminderState()).toEqual(s);
    expect(s.notifications.count).toBe(1);
  });

  it('unreadable or odd stored text reads as nothing dismissed', () => {
    for (const raw of [
      null,
      '',
      'not json',
      '[]',
      '{"home":5}',
      '{"home":{"until":-1,"count":"x"}}',
    ])
      expect(rem.parseReminderState(raw), String(raw)).toEqual(rem.EMPTY_REMINDER);
    expect(rem.parseReminderState('{"home":{"until":10,"count":2}}').home).toEqual({
      until: 10,
      count: 2,
    });
  });
});

describe('wiring', () => {
  const src = (f: string) => readFileSync(join(import.meta.dirname, '../src', f), 'utf8');
  it('is on the Notifications screen and on Home under the first rail, only while push is offered', () => {
    expect(src('account/NotificationsScreen.tsx')).toMatch(/<PushReminder surface="notifications"/);
    expect(src('account/HomeScreen.tsx')).toMatch(
      /<CatalogueRails open=\{shop\} \/>\}\s*\{\/\*[^]*?\*\/\}\s*\{me\.features\.push && <PushReminder surface="home"/,
    );
  });
  it('words say store-facing text only and the Turn on button reuses the push switch path', () => {
    const c = src('push/PushReminder.tsx');
    expect(c).toMatch(/turnOn\(\)/);
    expect(c).toMatch(/Linking\.openSettings\(\)/);
    expect(c).not.toMatch(/firm|partner portal/i);
  });
  it('owner look: yellow btnPrimary pill 38 high, teal link, actions under the text column', () => {
    const c = src('push/PushReminder.tsx');
    expect(c).toMatch(/backgroundColor: t\.btnPrimary/);
    expect(c).toMatch(/height: 38/);
    expect(c).toMatch(/TEXT_INSET = 52/);
    expect(c).toMatch(/color: az\.link/);
    expect(c).toMatch(/borderRadius: 12/);
  });
  it('words: title, never-asked line, declined line, Open Settings', async () => {
    const { PUSH_REMINDER_WORDS: w } = await import('@mygronext/shared');
    expect(w.title).toBe('Notifications are off');
    expect(w.never).toBe('Turn them on to hear about new offers, orders and deliveries.');
    expect(w.declined).toBe(
      'Switch on "Allow Notifications" for myGroNext in your phone\'s Settings.',
    );
    expect(w.settings).toBe('Open Settings');
  });
});
