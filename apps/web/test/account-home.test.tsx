// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Me } from '@mygronext/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import {
  FIRM_A,
  FIRM_B,
  fakeApi,
  held,
  me,
  noContent,
  notSynced,
  ok,
  stale,
} from './helpers/fake-api';
import '../src/styles/tokens.css';
import '../src/styles/base.css';

const NOW = new Date('2026-11-20T06:00:00.000Z'); // 11:30 IST
const FRESH = '2026-11-20T05:45:00.000Z'; // 11:15 IST
const OLD = '2026-11-20T03:30:00.000Z'; // 09:00 IST, 2.5 h before NOW

const summary = (over: Record<string, unknown> = {}, asOf = FRESH) =>
  ok({
    data: {
      outstanding: '123456.78',
      overdue: '45000.00',
      dueIn7: '12500.50',
      firm: { name: FIRM_A.name, cardCode: 'C-TEST-1' },
      ...over,
    },
    asOf,
  });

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

async function signedIn(m: Me = me()) {
  f.api({ 'GET /me': [ok(m)] });
  render(<App />);
  await screen.findByRole('banner');
  return userEvent.setup();
}

const figures = () => screen.getByRole('region', { name: 'Total Receivable' });
const nav = () => within(screen.getByRole('navigation', { name: 'Main' }));

describe('home', () => {
  it('home shows one Total Receivable card: total and overdue, no band or cards', async () => {
    f.api({ 'GET /account/summary': [summary()] });
    await signedIn();
    await waitFor(() => expect(figures()).toHaveTextContent('₹1,23,456.78 Dr'));
    const box = figures();
    // Home preview (11-12-2026): the card's heading is always "Total Receivable" (never
    // "Outstanding due"), the figure big, "incl. cheques in hand" under it; the top opens Outstanding
    expect(within(box).getByRole('heading', { level: 2 })).toHaveTextContent('Total Receivable');
    expect(box).toHaveTextContent('incl. cheques in hand · amounts include GST');
    expect(box).not.toHaveTextContent(/Outstanding due/);
    // Ruling R17: the H1 names the page; the firm is in the bar
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Home');
    // Ruling 127: overdue in red, a link to Outstanding, and nothing else of the old band
    const overdue = within(box)
      .getByText(/overdue$/)
      .closest('.rcv-od');
    expect(overdue).toHaveTextContent('₹45,000.00 overdue');
    expect(within(box).getByRole('link', { name: 'View Total Receivable' })).toHaveAttribute(
      'href',
      '#outstanding',
    );
    expect(within(box).queryByText('Due in 7 days')).toBeNull();
    expect(screen.queryByRole('region', { name: 'Account figures' })).toBeNull();
    expect(screen.queryByRole('list', { name: 'At a glance' })).toBeNull();
    expect(screen.queryByRole('list', { name: 'Quick actions' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Ageing of what is owed' })).toBeNull();
    expect(screen.queryByText(/^Updated /)).toBeNull();
    expect(screen.queryByText(/may not include/)).toBeNull();
    expect(document.body.textContent).not.toMatch(/credit limit|available|stock|dealer/i);
    expect(nav().getByRole('link', { name: 'Total Receivable' })).toHaveAttribute(
      'href',
      '#outstanding',
    );
    // Ruling 399: no Ledger tab.
    expect(nav().queryByRole('link', { name: 'Ledger' })).toBeNull();
    expect(nav().getByRole('link', { name: 'Documents' })).toHaveAttribute('href', '#documents');
    // the pilot never offers ordering, paying or chat (Ruling 58)
    expect(document.body.textContent).not.toMatch(/pay now|order|whatsapp|coming soon/i);
  });

  it('a credit balance shows Cr and no overdue line (Ruling 83)', async () => {
    f.api({
      'GET /account/summary': [
        summary({ outstanding: '-2500.00', overdue: '0.00', dueIn7: '0.00' }),
      ],
    });
    await signedIn();
    await waitFor(() => expect(figures()).toHaveTextContent('₹2,500.00 Cr'));
    expect(within(figures()).queryByText('Overdue')).toBeNull();
  });

  it('figures older than an hour: only the grey Updated line, no notice box (owner 11-12-2026)', async () => {
    f.api({ 'GET /account/summary': [summary({}, OLD)] });
    await signedIn();
    expect(await screen.findByText(/^Updated \d{2}-\d{2}-\d{4}, 09:00/)).toBeInTheDocument();
    expect(screen.queryByText(/may not include/)).toBeNull();
  });

  it('Ruling 399: no ledger link anywhere on Home or in the nav, for every role', async () => {
    for (const role of ['owner', 'accounts', 'purchaser', 'viewer'] as const) {
      f.api({ 'GET /account/summary': [summary()] });
      await signedIn(me({ role, firms: [{ ...FIRM_A, role }] }));
      await waitFor(() => expect(figures()).toHaveTextContent('₹1,23,456.78 Dr'));
      expect(screen.queryByRole('link', { name: /ledger|statement/i }), role).toBeNull();
      expect(document.querySelector('a[href="#ledger"]'), role).toBeNull();
      expect(
        nav()
          .getAllByRole('link')
          .map((a) => a.textContent),
        role,
      ).toEqual(['Home', 'Shop', 'Total Receivable', 'Documents', 'You']);
      const urls = vi.mocked(fetch).mock.calls.map(([u]) => String(u));
      expect(
        urls.filter((u) => u.includes('/ledger')),
        role,
      ).toEqual([]);
      cleanup();
    }
  });

  it('an old #ledger link shows Home, for every role', async () => {
    for (const role of ['owner', 'accounts', 'viewer'] as const) {
      window.history.replaceState(null, '', '/#ledger');
      f.api({ 'GET /account/summary': [summary()] });
      await signedIn(me({ role, firms: [{ ...FIRM_A, role }] }));
      await waitFor(() => expect(figures()).toBeInTheDocument());
      expect(screen.queryByRole('heading', { name: 'Ledger' })).toBeNull();
      cleanup();
    }
  });

  it('stale response shows no figures', async () => {
    f.api({ 'GET /account/summary': [stale('2026-11-18T12:40:00.000Z')] });
    await signedIn();
    expect(
      await screen.findByText(
        'Your account figures are being refreshed. They were last updated 18-11-2026 18:10.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Total Receivable' })).toBeNull();
    expect(document.body.textContent).not.toMatch(/₹/);
  });

  it('not yet synced says the account is being set up', async () => {
    f.api({ 'GET /account/summary': [notSynced] });
    await signedIn();
    expect(
      await screen.findByText('Your account is being set up. Please check back soon.'),
    ).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/₹/);
  });

  it('cache is cleared on firm switch', async () => {
    const two = me({
      firms: [
        { ...FIRM_A, role: 'owner' },
        { ...FIRM_B, role: 'owner' },
      ],
    });
    f.api({ 'GET /account/summary': [summary()] });
    const user = await signedIn(two);
    await waitFor(() => expect(figures()).toHaveTextContent('₹1,23,456.78 Dr'));

    // Firm B's figures never arrive, so nothing but the clear can drop firm A's copy.
    const b = held(summary({ outstanding: '999.00' }));
    f.api({
      'POST /me/firm': [ok({ firm: FIRM_B, role: 'owner' })],
      'GET /me': [ok({ ...two, firm: { ...FIRM_B, code: 'C-DEV-0002' } })],
      'GET /account/summary': [b.reply],
    });
    await user.click(screen.getAllByRole('button', { name: /Switch store$/ })[0]!);
    await user.click(screen.getByRole('button', { name: (n) => n.startsWith(`${FIRM_B.name},`) }));
    await waitFor(() => expect(screen.getByRole('banner')).toHaveTextContent(FIRM_B.name));
    expect(document.body.textContent).not.toContain('₹1,23,456.78');

    // Back to firm A: its old figures must not reappear before the server answers.
    const a = held(summary({ outstanding: '5.00' }));
    f.api({
      'POST /me/firm': [ok({ firm: FIRM_A, role: 'owner' })],
      'GET /me': [ok(two)],
      'GET /account/summary': [a.reply],
    });
    await user.click(screen.getAllByRole('button', { name: /Switch store$/ })[0]!);
    await user.click(screen.getByRole('button', { name: (n) => n.startsWith(`${FIRM_A.name},`) }));
    await waitFor(() => expect(screen.getByRole('banner')).toHaveTextContent(FIRM_A.name));
    expect(screen.getByText('Loading your account figures…')).toBeInTheDocument();
    expect(document.body.textContent).not.toContain('₹1,23,456.78');
    a.release();
    await waitFor(() => expect(figures()).toHaveTextContent('₹5.00 Dr'));
    expect(f.sent('GET', '/account/summary')).toHaveLength(3);
    b.release();
  });

  it('cache is cleared on logout', async () => {
    f.api({ 'GET /account/summary': [summary()] });
    const user = await signedIn();
    await waitFor(() => expect(figures()).toHaveTextContent('₹1,23,456.78 Dr'));
    f.api({ 'POST /auth/logout': [noContent] });
    await user.click(nav().getByRole('link', { name: 'You' })); // Log out is at the end of You
    await user.click(await screen.findByRole('button', { name: 'Log out' }));
    await screen.findByRole('heading', { name: 'Sign in' });
    cleanup();
    window.history.replaceState(null, '', '/'); // the next visit starts at Home
    const next = held(summary({ outstanding: '10.00' }));
    f.api({ 'GET /account/summary': [next.reply] });
    await signedIn();
    expect(screen.getByText('Loading your account figures…')).toBeInTheDocument();
    expect(document.body.textContent).not.toContain('₹1,23,456.78');
    next.release();
    await waitFor(() => expect(figures()).toHaveTextContent('₹10.00 Dr'));
  });

  it('a page open shows the copy at once and always asks the server again', async () => {
    f.api({ 'GET /account/summary': [summary()] });
    const user = await signedIn();
    await waitFor(() => expect(figures()).toHaveTextContent('₹1,23,456.78 Dr'));
    f.api({ 'GET /account/outstanding': [notSynced] });
    await user.click(nav().getByRole('link', { name: 'Total Receivable' }));
    const fresh = held(summary({ outstanding: '777.00' }));
    f.api({ 'GET /account/summary': [fresh.reply] });
    await user.click(nav().getByRole('link', { name: 'Home' }));
    expect(figures()).toHaveTextContent('₹1,23,456.78 Dr'); // the copy, instantly
    expect(f.sent('GET', '/account/summary')).toHaveLength(2);
    fresh.release();
    await waitFor(() => expect(figures()).toHaveTextContent('₹777.00 Dr'));
  });

  it('a copy older than 30 minutes is not shown (Ruling 396; was 5)', async () => {
    f.api({ 'GET /account/summary': [summary()] });
    const user = await signedIn();
    await waitFor(() => expect(figures()).toHaveTextContent('₹1,23,456.78 Dr'));
    f.api({ 'GET /account/outstanding': [notSynced] });
    await user.click(nav().getByRole('link', { name: 'Total Receivable' }));
    vi.setSystemTime(NOW.getTime() + 31 * 60_000);
    const later = held(summary({ outstanding: '1.00' }));
    f.api({ 'GET /account/summary': [later.reply] });
    await user.click(nav().getByRole('link', { name: 'Home' }));
    expect(screen.getByText('Loading your account figures…')).toBeInTheDocument();
    expect(document.body.textContent).not.toContain('₹1,23,456.78');
    later.release();
    await waitFor(() => expect(figures()).toHaveTextContent('₹1.00 Dr'));
  });

  it('past 24 hours the figures go and the stale notice shows (Ruling 78)', async () => {
    f.api({ 'GET /account/summary': [summary()] });
    const user = await signedIn();
    await waitFor(() => expect(figures()).toHaveTextContent('₹1,23,456.78 Dr'));
    f.api({ 'GET /account/outstanding': [notSynced] });
    await user.click(nav().getByRole('link', { name: 'Total Receivable' }));
    vi.setSystemTime(NOW.getTime() + 25 * 60 * 60_000);
    f.api({ 'GET /account/summary': [stale(FRESH)] });
    await user.click(nav().getByRole('link', { name: 'Home' }));
    expect(document.body.textContent).not.toMatch(/₹/);
    expect(
      await screen.findByText(
        'Your account figures are being refreshed. They were last updated 20-11-2026 11:15.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Total Receivable' })).toBeNull();
    expect(f.sent('GET', '/account/summary')).toHaveLength(2);
  });

  it('the documents link opens that page', async () => {
    f.api({ 'GET /account/summary': [summary()] });
    const user = await signedIn();
    await user.click(nav().getByRole('link', { name: 'Documents' }));
    expect(screen.getByRole('heading', { name: 'Documents' })).toBeInTheDocument();
  });
});
