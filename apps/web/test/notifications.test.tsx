// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Me } from '@mygronext/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import { BELL_POLL_MS } from '../src/account/Notifications';
import type { WebPushProvider } from '../src/push/provider';
import { setPushProvider } from '../src/push/push';
import { FIRM_A, FIRM_B, apiError, fakeApi, held, me, ok } from './helpers/fake-api';

// Notifications (plan 10, Rulings 188-195). Every firm, number and name is synthetic.

const NOW = new Date('2026-11-22T06:00:00.000Z'); // 11:30 IST
const NID = (n: number) => `5e000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const OFFER = '6f000000-0000-4000-8000-000000000001';

const note = (n: number, over: Record<string, unknown> = {}) => ({
  id: NID(n),
  kind: 'invoice',
  title: `Invoice IN 500${n} raised`,
  body: 'Dated 21-11-2026. See it in Documents.',
  at: '2026-11-22T05:00:00.000Z',
  read: false,
  link: { page: 'documents', number: `500${n}` },
  ...over,
});
const list = (items: unknown[], unread = items.length) =>
  ok({ data: { items, unread }, asOf: NOW.toISOString() });
const count = (n: number) => ok({ data: { unread: n } });

let f: ReturnType<typeof fakeApi>;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  f = fakeApi();
});
afterEach(() => {
  setPushProvider(null);
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

async function open(hash: string, m: Me = me()) {
  window.history.replaceState(null, '', `/${hash}`);
  f.api({ 'GET /me': [ok(m)] });
  render(<App />);
  await screen.findByRole('banner');
  return userEvent.setup();
}
const bell = () => within(screen.getByRole('banner')).getByRole('link', { name: /^Notifications/ });

describe('the bell (Ruling 195)', () => {
  it('sits before Call GroNext and shows the unread count, 9+ past 9', async () => {
    f.api({ 'GET /notifications/count': [count(3)] });
    await open('');
    await waitFor(() => expect(bell()).toHaveAccessibleName('Notifications, 3 unread'));
    expect(bell()).toHaveAttribute('href', '#notifications');
    expect(bell()).toHaveTextContent('3');
    const links = within(screen.getByRole('banner')).getAllByRole('link');
    const at = (name: RegExp) =>
      links.findIndex(
        (l) => name.test(l.textContent ?? '') || name.test(l.getAttribute('aria-label') ?? ''),
      );
    expect(at(/^Notifications/)).toBeLessThan(at(/Call GroNext/));
    cleanup();
    f.api({ 'GET /notifications/count': [count(42)] });
    await open('');
    await waitFor(() => expect(bell()).toHaveTextContent('9+'));
    expect(bell()).toHaveAccessibleName('Notifications, more than 9 unread');
  });

  it('no badge with nothing unread, and a failed count shows no error in the band', async () => {
    f.api({ 'GET /notifications/count': [count(0)] });
    await open('');
    await waitFor(() => expect(f.sent('GET', '/notifications/count')).toHaveLength(1));
    await waitFor(() => expect(bell().querySelector('.bell-badge')).toBeNull());
    expect(bell()).toHaveAccessibleName('Notifications');
    cleanup();
    f.api({ 'GET /notifications/count': [{ status: 500 }] });
    await open('');
    await waitFor(() => expect(f.sent('GET', '/notifications/count').length).toBeGreaterThan(1));
    expect(bell()).toHaveAccessibleName('Notifications');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('asks again every 60 seconds while the page is visible, not while hidden', async () => {
    const timers = vi.spyOn(window, 'setInterval');
    f.api({ 'GET /notifications/count': [count(1), count(2)] });
    await open('');
    await waitFor(() => expect(bell()).toHaveAccessibleName('Notifications, 1 unread'));
    const poll = timers.mock.calls.find((c) => c[1] === BELL_POLL_MS)?.[0] as () => void;
    expect(poll).toBeTypeOf('function');
    act(() => poll());
    await waitFor(() => expect(bell()).toHaveAccessibleName('Notifications, 2 unread'));
    const before = f.sent('GET', '/notifications/count').length;
    const vis = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    act(() => poll());
    act(() => poll());
    expect(f.sent('GET', '/notifications/count')).toHaveLength(before);
    vis.mockRestore();
    timers.mockRestore();
  });

  it('a firm switch drops the count and asks for the new firm', async () => {
    const two = me({
      firms: [
        { ...FIRM_A, role: 'owner' },
        { ...FIRM_B, role: 'owner' },
      ],
    });
    f.api({ 'GET /notifications/count': [count(5)] });
    const user = await open('', two);
    await waitFor(() => expect(bell()).toHaveTextContent('5'));
    const b = held(count(1));
    f.api({
      'POST /me/firm': [ok({ firm: FIRM_B, role: 'owner' })],
      'GET /me': [ok({ ...two, firm: { ...FIRM_B, code: 'C-DEV-0002' } })],
      'GET /notifications/count': [b.reply],
    });
    await user.click(screen.getAllByRole('button', { name: /Switch Business Partner$/ })[0]!);
    await user.click(screen.getByRole('button', { name: (n) => n.startsWith(`${FIRM_B.name},`) }));
    await waitFor(() => expect(screen.getByRole('banner')).toHaveTextContent(FIRM_B.name));
    expect(bell()).toHaveAccessibleName('Notifications');
    b.release();
    await waitFor(() => expect(bell()).toHaveAccessibleName('Notifications, 1 unread'));
  });
});

describe('#notifications', () => {
  it('lists the notices under Home, newest first, with no amount, link text or stock', async () => {
    f.api({
      'GET /notifications/count': [count(2)],
      'GET /notifications': [
        list(
          [
            note(1),
            note(2, {
              kind: 'offer',
              title: 'New brand offer from Lumen',
              body: 'Lumen card cashback · Valid to 30-11-2026',
              link: { page: 'offer', id: OFFER },
              read: true,
            }),
            note(3, {
              kind: 'receipt',
              title: 'Payment received: RCT 77',
              body: 'Dated 21-11-2026. Thank you.',
              link: { page: 'outstanding' },
            }),
          ],
          2,
        ),
      ],
    });
    await open('#notifications');
    expect(await screen.findByRole('heading', { level: 1, name: 'Notifications' })).toBeVisible();
    const tabs = screen.getByRole('navigation', { name: 'Main' });
    expect(within(tabs).getByRole('link', { name: 'Home' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(bell()).toHaveAttribute('aria-current', 'page');
    const rows = screen.getAllByRole('listitem').filter((li) => li.classList.contains('note-row'));
    expect(rows.map((r) => r.querySelector('.note-title')?.textContent)).toEqual([
      'Unread: Invoice IN 5001 raised',
      'New brand offer from Lumen',
      'Unread: Payment received: RCT 77',
    ]);
    expect(rows[0]).toHaveTextContent('22-11-2026, 10:30');
    // Ruling 399: a payment received opens Outstanding; no notice links to a ledger.
    expect(rows[2]?.querySelector('a')?.getAttribute('href')).toBe('#outstanding');
    expect(document.querySelector('a[href="#ledger"]')).toBeNull();
    const page = document.querySelector('.note-page')?.textContent ?? '';
    expect(page).not.toMatch(/₹|http|www\.|stock|available|dealer|coming soon/i);
    expect(screen.getByRole('button', { name: 'Mark all as read' })).toBeVisible();
    // Alert settings are not shown while neither message alerts nor push are on (the pilot).
    expect(screen.queryByRole('heading', { name: 'Alerts' })).toBeNull();
    expect(f.sent('GET', '/notifications/prefs')).toHaveLength(0);
  });

  it('opening a notice marks it read and goes to its page; a document opens Documents with its number', async () => {
    f.api({
      'GET /notifications/count': [count(2)],
      'GET /notifications': [
        list([note(1), note(2, { kind: 'launch', link: { page: 'product', id: OFFER } })]),
      ],
      'POST /notifications/read': [count(1)],
      'GET /documents?type=IN&from=2026-04-01&to=2026-11-22&q=5001': [
        ok({ data: { items: [], nextCursor: null }, asOf: NOW.toISOString() }),
      ],
    });
    const user = await open('#notifications');
    await user.click(await screen.findByRole('link', { name: /Invoice IN 5001 raised/ }));
    await waitFor(() => expect(f.sent('POST', '/notifications/read')).toHaveLength(1));
    await waitFor(() => expect(window.location.hash).toBe('#documents'));
    expect(await screen.findByRole('searchbox', { name: 'Search by number' })).toHaveValue('5001');
    await waitFor(() => expect(bell()).toHaveAccessibleName('Notifications, 1 unread'));
  });

  it('Mark all as read marks every one and clears the badge', async () => {
    f.api({
      'GET /notifications/count': [count(2)],
      'GET /notifications': [list([note(1), note(2)])],
      'POST /notifications/read': [count(0)],
    });
    const user = await open('#notifications');
    await user.click(await screen.findByRole('button', { name: 'Mark all as read' }));
    await waitFor(() => expect(bell()).toHaveAccessibleName('Notifications'));
    expect(screen.queryByRole('button', { name: 'Mark all as read' })).toBeNull();
    expect(document.querySelectorAll('.note-unread')).toHaveLength(0);
  });

  it('an empty list says so plainly, and a failure offers Try again', async () => {
    f.api({ 'GET /notifications': [list([])] });
    await open('#notifications');
    expect(await screen.findByText(/Nothing new for Shree Traders/)).toBeVisible();
    cleanup();
    f.api({ 'GET /notifications': [{ status: 500 }, list([note(1)])] });
    const user = await open('#notifications');
    await user.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('link', { name: /Invoice IN 5001 raised/ })).toBeVisible();
  });

  it('message settings show only when message alerts are on, and save', async () => {
    f.api({
      'GET /notifications': [list([])],
      'GET /notifications/prefs': [
        ok({
          data: {
            on: ['documents'],
            quiet: { from: '21:00', to: '09:00' },
            categories: ['documents', 'offers', 'launches'],
          },
        }),
      ],
      'PUT /notifications/prefs': [
        ok({
          data: {
            on: ['documents', 'offers'],
            quiet: null,
            categories: ['documents', 'offers', 'launches'],
          },
        }),
      ],
    });
    const user = await open(
      '#notifications',
      me({
        role: 'viewer',
        firms: [{ ...FIRM_A, role: 'viewer' }],
        features: { deliveries: false, messages: true, ordering: false, push: false },
      }),
    );
    expect(await screen.findByRole('heading', { name: 'Alerts' })).toBeVisible();
    expect(await screen.findByText(/never an amount\. Reply STOP to stop them/)).toBeVisible();
    expect(screen.queryByRole('checkbox', { name: 'Notifications in this browser' })).toBeNull();
    expect(f.sent('GET', '/push/subscription')).toHaveLength(0);
    expect(screen.queryByRole('checkbox', { name: 'Payments received' })).toBeNull();
    expect(screen.getByRole('checkbox', { name: 'Invoices and credit notes' })).toBeChecked();
    await user.click(screen.getByRole('checkbox', { name: 'Customer offers' }));
    await user.click(screen.getByRole('checkbox', { name: /Quiet hours/ }));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Saved.');
    expect(f.sent('PUT', '/notifications/prefs')).toHaveLength(1);
  });
});

// ---- plan 15: the Alerts section, the browser push switch and a tapped push (Rulings 315-326)

const KEY = 'B'.repeat(87);
const PUSH = { deliveries: false, messages: false, ordering: false, push: true };
const prefs = (categories: string[], on = categories) =>
  ok({ data: { on, quiet: { from: '21:00', to: '09:00' }, categories } });
const pushState = (on: boolean) => ok({ data: { on, mode: 'live', vapidPublicKey: KEY } });

function browser(o: Partial<WebPushProvider> = {}) {
  const p = {
    supported: vi.fn(() => true),
    permission: vi.fn((): 'granted' | 'denied' | 'default' => 'default'),
    subscribe: vi.fn(async () => ({
      platform: 'web' as const,
      endpoint: 'https://fcm.googleapis.com/fcm/send/x1',
      keys: { p256dh: KEY, auth: 'A'.repeat(22) },
    })),
    current: vi.fn(async () => undefined),
    unsubscribe: vi.fn(async () => undefined),
    ...o,
  };
  setPushProvider(p as WebPushProvider);
  return p;
}

describe('Alerts (plan 15)', () => {
  it('alerts: nothing is rendered when neither messages nor push is offered', async () => {
    const p = browser();
    f.api({ 'GET /notifications': [list([])] });
    await open('#notifications');
    await screen.findByText(/Nothing new/);
    expect(screen.queryByRole('heading', { name: 'Alerts' })).toBeNull();
    expect(screen.queryByRole('checkbox', { name: 'Notifications in this browser' })).toBeNull();
    expect(f.sent('GET', '/push/subscription')).toHaveLength(0);
    expect(f.sent('GET', '/notifications/prefs')).toHaveLength(0);
    expect(p.current).not.toHaveBeenCalled();
  });

  it('alerts: with push only, the switch and the groups show and the word WhatsApp does not', async () => {
    browser();
    f.api({
      'GET /notifications': [list([])],
      'GET /notifications/prefs': [prefs(['documents', 'payments', 'offers', 'launches'])],
      'GET /push/subscription': [pushState(false)],
    });
    await open('#notifications', me({ features: PUSH }));
    expect(await screen.findByRole('heading', { name: 'Alerts' })).toBeVisible();
    expect(
      await screen.findByRole('checkbox', { name: 'Notifications in this browser' }),
    ).not.toBeChecked();
    expect(screen.getByText(/It names the document, the order or the brand\./)).toBeVisible();
    expect(screen.getByRole('group', { name: 'Tell me about' })).toBeVisible();
    expect(screen.getByRole('checkbox', { name: /alerts wait until they end/ })).toBeChecked();
    expect(document.querySelector('.note-settings')?.textContent).not.toMatch(/WhatsApp/);
  });

  it('alerts (Ruling 457): the amounts switch shows only while the API sends amounts, defaults off, and saves', async () => {
    browser();
    const base = {
      on: ['documents'],
      quiet: { from: '21:00', to: '09:00' },
      categories: ['documents', 'payments'],
    };
    f.api({
      'GET /notifications': [list([])],
      'GET /notifications/prefs': [ok({ data: { ...base, amounts: false } })],
      'GET /push/subscription': [pushState(false)],
      'PUT /notifications/prefs': [ok({ data: { ...base, amounts: true } })],
    });
    const user = await open('#notifications', me({ features: PUSH }));
    const box = await screen.findByRole('checkbox', { name: 'Show amounts in notifications' });
    expect(box).not.toBeChecked();
    expect(
      screen.getByText(/Settings › Notifications › Show Previews › When Unlocked/),
    ).toBeVisible();
    await user.click(box);
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(f.sent('PUT', '/notifications/prefs')).toHaveLength(1));
    expect(f.sent('PUT', '/notifications/prefs')[0]?.body).toMatchObject({ amounts: true });
  });

  it('alerts (Ruling 457): no amounts in the answer, no switch and no field in the save', async () => {
    browser();
    f.api({
      'GET /notifications': [list([])],
      'GET /notifications/prefs': [prefs(['documents', 'payments'])],
      'GET /push/subscription': [pushState(false)],
      'PUT /notifications/prefs': [prefs(['documents', 'payments'])],
    });
    const user = await open('#notifications', me({ features: PUSH }));
    await screen.findByRole('checkbox', { name: 'Notifications in this browser' });
    expect(screen.queryByRole('checkbox', { name: 'Show amounts in notifications' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(f.sent('PUT', '/notifications/prefs')).toHaveLength(1));
    expect(f.sent('PUT', '/notifications/prefs')[0]?.body).not.toHaveProperty('amounts');
  });

  it('alerts: with push offered only to the app, the settings answer 404 and nothing shows', async () => {
    browser();
    f.api({
      'GET /notifications': [list([])],
      'GET /notifications/prefs': [apiError(404, 'not_found')],
      'GET /push/subscription': [apiError(404, 'not_found')],
    });
    await open('#notifications', me({ features: PUSH }));
    await waitFor(() => expect(f.sent('GET', '/notifications/prefs')).toHaveLength(1));
    // The heading shows while the settings load; the 404 then removes the whole section.
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Alerts' })).toBeNull());
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('alerts: Order updates is listed when the API lists it', async () => {
    browser();
    f.api({
      'GET /notifications': [list([])],
      'GET /notifications/prefs': [prefs(['documents', 'orders'])],
      'GET /push/subscription': [pushState(true)],
    });
    await open('#notifications', me({ features: PUSH }));
    expect(await screen.findByRole('checkbox', { name: 'Order updates' })).toBeChecked();
    expect(
      await screen.findByRole('checkbox', { name: 'Notifications in this browser' }),
    ).toBeChecked();
  });

  it('push switch: turning it on calls turnOn once; blocked shows the browser-settings line', async () => {
    const p = browser();
    f.api({
      'GET /notifications': [list([])],
      'GET /notifications/prefs': [prefs(['documents'])],
      'GET /push/subscription': [pushState(false)],
      'PUT /push/subscription': [pushState(true)],
    });
    const user = await open('#notifications', me({ features: PUSH }));
    const box = await screen.findByRole('checkbox', { name: 'Notifications in this browser' });
    await user.click(box);
    await waitFor(() => expect(box).toBeChecked());
    expect(p.subscribe).toHaveBeenCalledTimes(1);
    expect(f.sent('PUT', '/push/subscription')).toHaveLength(1);
    cleanup();
    browser({ subscribe: vi.fn(async () => 'denied' as const) });
    const u2 = await open('#notifications', me({ features: PUSH }));
    await u2.click(await screen.findByRole('checkbox', { name: 'Notifications in this browser' }));
    expect(await screen.findByRole('status')).toHaveTextContent(
      "Notifications are blocked for myGroNext in this browser. Allow them in the browser's site settings, then turn this on.",
    );
  });

  it('push switch: not rendered where the browser cannot do it', async () => {
    browser({ supported: vi.fn(() => false) });
    f.api({
      'GET /notifications': [list([])],
      'GET /notifications/prefs': [prefs(['documents'])],
      'GET /push/subscription': [pushState(false)],
    });
    await open('#notifications', me({ features: PUSH }));
    expect(await screen.findByRole('heading', { name: 'Alerts' })).toBeVisible();
    await waitFor(() => expect(f.sent('GET', '/push/subscription').length).toBeGreaterThan(0));
    expect(screen.queryByRole('checkbox', { name: 'Notifications in this browser' })).toBeNull();
  });

  it('notice link: #notice/<id>/<firm> opens the notice as a click does and marks it read', async () => {
    browser();
    f.api({
      'GET /notifications': [
        list([note(1), note(2, { kind: 'launch', link: { page: 'product', id: OFFER } })]),
      ],
      'POST /notifications/read': [count(1)],
    });
    await open(`#notice/${NID(2)}/${FIRM_A.id}`);
    await waitFor(() => expect(window.location.hash).toBe(`#product/${OFFER}`));
    expect(f.sent('POST', '/notifications/read')).toHaveLength(1);
  });

  it('notice link: another firm of mine switches first; a firm that is not mine opens the list', async () => {
    browser();
    const two = me({
      firms: [
        { ...FIRM_A, role: 'owner' },
        { ...FIRM_B, role: 'owner' },
      ],
    });
    f.api({
      'GET /notifications': [
        list([note(3, { kind: 'launch', link: { page: 'product', id: OFFER } })]),
      ],
      'POST /me/firm': [ok({ firm: FIRM_B, role: 'owner' })],
      'POST /notifications/read': [count(0)],
    });
    window.history.replaceState(null, '', `/#notice/${NID(3)}/${FIRM_B.id}`);
    f.api({
      'GET /me': [ok(two), ok({ ...two, firm: { ...FIRM_B, code: 'C-DEV-0002' } })],
    });
    render(<App />);
    await waitFor(() => expect(f.sent('POST', '/me/firm')).toHaveLength(1));
    await waitFor(() => expect(window.location.hash).toBe(`#product/${OFFER}`));
    cleanup();
    f.api({ 'GET /notifications': [list([note(1)])] });
    await open(`#notice/${NID(1)}/${'9'.repeat(8)}-0000-4000-8000-000000000000`);
    await waitFor(() => expect(window.location.hash).toBe('#notifications'));
    expect(await screen.findByRole('link', { name: /Invoice IN 5001 raised/ })).toBeVisible();
    expect(f.sent('POST', '/me/firm')).toHaveLength(1);
  });

  it('notice link: a notice that is gone leaves the list open; a malformed link opens the list', async () => {
    browser();
    f.api({ 'GET /notifications': [list([note(1)])] });
    await open(`#notice/${NID(9)}/${FIRM_A.id}`);
    expect(await screen.findByRole('link', { name: /Invoice IN 5001 raised/ })).toBeVisible();
    expect(window.location.hash).toBe('#notifications');
    expect(f.sent('POST', '/notifications/read')).toHaveLength(0);
    cleanup();
    await open('#notice/not-a-uuid/x');
    expect(window.location.hash).toBe('#notifications');
    expect(await screen.findByRole('link', { name: /Invoice IN 5001 raised/ })).toBeVisible();
  });

  it('session: sync runs after sign-in only when features.push; log out drops the browser subscription', async () => {
    const p = browser({ current: vi.fn(async () => null) });
    f.api({
      'GET /push/subscription': [pushState(false)],
      'POST /push/subscription/sync': [pushState(false)],
      'POST /auth/logout': [{ status: 204 }],
    });
    const user = await open('', me());
    expect(p.current).not.toHaveBeenCalled();
    expect(f.sent('POST', '/push/subscription/sync')).toHaveLength(0);
    cleanup();
    // Ruling 417: Log out is the last row of the You page, not in the band
    const u2 = await open('#account', me({ features: PUSH }));
    await waitFor(() => expect(f.sent('POST', '/push/subscription/sync')).toHaveLength(1));
    void user;
    await u2.click(await screen.findByRole('button', { name: 'Log out' }));
    await waitFor(() => expect(f.sent('POST', '/auth/logout')).toHaveLength(1));
    expect(p.unsubscribe).toHaveBeenCalled();
  });

  it('wording: the Alerts section never says coming soon, soon, stock, or an amount', async () => {
    browser({ permission: vi.fn(() => 'denied' as const) });
    f.api({
      'GET /notifications': [list([])],
      'GET /notifications/prefs': [prefs(['documents', 'payments', 'orders'])],
      'GET /push/subscription': [pushState(false)],
    });
    await open('#notifications', me({ features: { ...PUSH, messages: true } }));
    await screen.findByRole('checkbox', { name: 'Notifications in this browser' });
    const text = document.querySelector('.note-settings')?.textContent ?? '';
    expect(text).not.toMatch(/coming soon|\bsoon\b|stock|₹|\d+\.\d{2}|rupee/i);
  });
});
