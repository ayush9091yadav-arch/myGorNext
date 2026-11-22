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

const figures = () => screen.getByRole('region', { name: 'Your account' });
const nav = () => within(screen.getByRole('navigation', { name: 'Main' }));

describe('home', () => {
  it('home shows one compact account card: total and overdue, no band or cards', async () => {
    f.api({ 'GET /account/summary': [summary()] });
    await signedIn();
    await waitFor(() => expect(figures()).toHaveTextContent('₹1,23,456.78 Dr'));
    const box = figures();
    // one label in two lines: "Total outstanding", then a small "(incl. cheques in hand)"
    const lead = within(box).getByText(/^Total outstanding/);
    expect(lead).toHaveTextContent('Total outstanding (incl. cheques in hand)');
    expect(within(lead).getByText('(incl. cheques in hand)')).toHaveClass('fig-sub');
    // Ruling R17: the H1 names the page; the firm is in the bar
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Home');
    // Ruling 127: overdue in red, a link to Outstanding, and nothing else of the old band
    const overdue = within(box).getByText('Overdue').closest('div');
    expect(overdue).toHaveClass('is-bad');
    expect(overdue).toHaveTextContent('₹45,000.00');
    expect(within(box).getByRole('link', { name: 'View outstanding' })).toHaveAttribute(
      'href',
      '#outstanding',
    );
    expect(within(box).queryByText('Due in 7 days')).toBeNull();
    expect(screen.queryByRole('region', { name: 'Account figures' })).toBeNull();
    expect(screen.queryByRole('list', { name: 'At a glance' })).toBeNull();
    expect(screen.queryByRole('list', { name: 'Quick actions' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Ageing of what is owed' })).toBeNull();
    expect(screen.getByText('Updated 20-11-2026, 11:15')).toBeInTheDocument();
    expect(screen.queryByText(/may not include/)).toBeNull();
    expect(document.body.textContent).not.toMatch(/credit limit|available|stock|dealer/i);
    expect(nav().getByRole('link', { name: 'Outstanding' })).toHaveAttribute(
      'href',
      '#outstanding',
    );
    expect(nav().getByRole('link', { name: 'Ledger' })).toHaveAttribute('href', '#ledger');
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

  it('figures older than an hour carry a notice', async () => {
    f.api({ 'GET /account/summary': [summary({}, OLD)] });
    await signedIn();
    expect(
      await screen.findByText(
        "These figures were last updated at 09:00 and may not include today's latest entries.",
      ),
    ).toBeInTheDocument();
  });

  it('ledger link hidden for purchaser and viewer', async () => {
    for (const role of ['purchaser', 'viewer'] as const) {
      f.api({ 'GET /account/summary': [summary()] });
      await signedIn(me({ role, firms: [{ ...FIRM_A, role }] }));
      await waitFor(() => expect(figures()).toHaveTextContent('₹1,23,456.78 Dr'));
      expect(screen.queryByRole('link', { name: 'Ledger' })).toBeNull();
      expect(screen.queryByRole('link', { name: /ledger/i })).toBeNull();
      expect(nav().getByRole('link', { name: 'Outstanding' })).toBeInTheDocument();
      expect(nav().getByRole('link', { name: 'Documents' })).toBeInTheDocument();
      cleanup();
    }
  });

  it('accounts sees the ledger in the nav', async () => {
    f.api({ 'GET /account/summary': [summary()] });
    await signedIn(me({ role: 'accounts', firms: [{ ...FIRM_A, role: 'accounts' }] }));
    expect(
      nav()
        .getAllByRole('link')
        .map((a) => a.textContent),
    ).toEqual(['Home', 'Shop', 'Outstanding', 'Ledger', 'Documents', 'Account']);
  });

  it('#ledger typed by a viewer shows Home, not the ledger', async () => {
    window.history.replaceState(null, '', '/#ledger');
    f.api({ 'GET /account/summary': [summary()] });
    await signedIn(me({ role: 'viewer', firms: [{ ...FIRM_A, role: 'viewer' }] }));
    await waitFor(() => expect(figures()).toBeInTheDocument());
    expect(screen.queryByRole('heading', { name: 'Ledger' })).toBeNull();
  });

  it('stale response shows no figures', async () => {
    f.api({ 'GET /account/summary': [stale('2026-11-18T12:40:00.000Z')] });
    await signedIn();
    expect(
      await screen.findByText(
        'Your account figures are being refreshed. They were last updated 18-11-2026 18:10.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Your account' })).toBeNull();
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
    await user.click(screen.getByRole('button', { name: 'Switch firm' }));
    await user.click(screen.getByRole('button', { name: FIRM_B.name }));
    await waitFor(() => expect(screen.getByRole('banner')).toHaveTextContent(FIRM_B.name));
    expect(document.body.textContent).not.toContain('₹1,23,456.78');

    // Back to firm A: its old figures must not reappear before the server answers.
    const a = held(summary({ outstanding: '5.00' }));
    f.api({
      'POST /me/firm': [ok({ firm: FIRM_A, role: 'owner' })],
      'GET /me': [ok(two)],
      'GET /account/summary': [a.reply],
    });
    await user.click(screen.getByRole('button', { name: 'Switch firm' }));
    await user.click(screen.getByRole('button', { name: FIRM_A.name }));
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
    await user.click(screen.getByRole('button', { name: 'Log out' }));
    await screen.findByRole('heading', { name: 'Welcome, partner' });
    cleanup();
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
    await user.click(nav().getByRole('link', { name: 'Outstanding' }));
    const fresh = held(summary({ outstanding: '777.00' }));
    f.api({ 'GET /account/summary': [fresh.reply] });
    await user.click(nav().getByRole('link', { name: 'Home' }));
    expect(figures()).toHaveTextContent('₹1,23,456.78 Dr'); // the copy, instantly
    expect(f.sent('GET', '/account/summary')).toHaveLength(2);
    fresh.release();
    await waitFor(() => expect(figures()).toHaveTextContent('₹777.00 Dr'));
  });

  it('a copy older than 5 minutes is not shown', async () => {
    f.api({ 'GET /account/summary': [summary()] });
    const user = await signedIn();
    await waitFor(() => expect(figures()).toHaveTextContent('₹1,23,456.78 Dr'));
    f.api({ 'GET /account/outstanding': [notSynced] });
    await user.click(nav().getByRole('link', { name: 'Outstanding' }));
    vi.setSystemTime(NOW.getTime() + 6 * 60_000);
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
    await user.click(nav().getByRole('link', { name: 'Outstanding' }));
    vi.setSystemTime(NOW.getTime() + 25 * 60 * 60_000);
    f.api({ 'GET /account/summary': [stale(FRESH)] });
    await user.click(nav().getByRole('link', { name: 'Home' }));
    expect(document.body.textContent).not.toMatch(/₹/);
    expect(
      await screen.findByText(
        'Your account figures are being refreshed. They were last updated 20-11-2026 11:15.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Your account' })).toBeNull();
    expect(f.sent('GET', '/account/summary')).toHaveLength(2);
  });

  it('the ledger and documents links open those pages', async () => {
    f.api({ 'GET /account/summary': [summary()] });
    const user = await signedIn();
    await user.click(nav().getByRole('link', { name: 'Ledger' }));
    expect(screen.getByRole('heading', { name: 'Ledger' })).toBeInTheDocument();
    expect(screen.queryByText('Coming next')).toBeNull();
    expect(screen.getByRole('button', { name: /01-04-2026 – 19-11-2026/ })).toBeInTheDocument();
    await user.click(nav().getByRole('link', { name: 'Documents' }));
    expect(screen.getByRole('heading', { name: 'Documents' })).toBeInTheDocument();
  });
});
