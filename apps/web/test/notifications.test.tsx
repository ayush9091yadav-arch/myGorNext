// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Me } from '@mygronext/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import { BELL_POLL_MS } from '../src/account/Notifications';
import { FIRM_A, FIRM_B, fakeApi, held, me, ok } from './helpers/fake-api';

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
    // Message settings are not shown while message alerts are off (the pilot).
    expect(screen.queryByRole('heading', { name: 'WhatsApp messages' })).toBeNull();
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
        features: { deliveries: false, messages: true, ordering: false },
      }),
    );
    expect(await screen.findByRole('heading', { name: 'WhatsApp messages' })).toBeVisible();
    expect(screen.getByText(/never an amount\. Reply STOP to stop them/)).toBeVisible();
    expect(screen.queryByRole('checkbox', { name: 'Payments received' })).toBeNull();
    expect(screen.getByRole('checkbox', { name: 'Invoices and credit notes' })).toBeChecked();
    await user.click(screen.getByRole('checkbox', { name: 'Customer offers' }));
    await user.click(screen.getByRole('checkbox', { name: /Quiet hours/ }));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Saved.');
    expect(f.sent('PUT', '/notifications/prefs')).toHaveLength(1);
  });
});
