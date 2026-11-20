// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Me } from '@mygronext/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import { FIRM_A, FIRM_B, fakeApi, me, noContent, notSynced, ok, stale } from './helpers/fake-api';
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

const figures = () => screen.getByRole('region', { name: 'Account summary' });

describe('home', () => {
  it('home shows outstanding, overdue and due in 7 days only', async () => {
    f.api({ 'GET /account/summary': [summary()] });
    await signedIn();
    await waitFor(() => expect(figures()).toHaveTextContent('₹1,23,456.78 Dr'));
    const box = figures();
    expect(within(box).getByText('Outstanding')).toBeInTheDocument();
    expect(within(box).getByText('Overdue')).toBeInTheDocument();
    expect(within(box).getByText('Due in 7 days')).toBeInTheDocument();
    expect(box).toHaveTextContent('₹45,000.00');
    expect(box).toHaveTextContent('₹12,500.50');
    expect(screen.getByText('Updated 20-11-2026, 11:15')).toBeInTheDocument();
    expect(screen.queryByText(/may not include/)).toBeNull();
    expect(document.body.textContent).not.toMatch(/credit limit|available|stock|dealer/i);
    expect(screen.getByRole('link', { name: 'View outstanding' })).toHaveAttribute(
      'href',
      '#outstanding',
    );
    expect(screen.getByRole('link', { name: 'View ledger' })).toHaveAttribute('href', '#ledger');
    expect(screen.getByRole('link', { name: 'View documents' })).toHaveAttribute(
      'href',
      '#documents',
    );
  });

  it('a credit balance shows Cr and overdue nil (Ruling 83)', async () => {
    f.api({
      'GET /account/summary': [
        summary({ outstanding: '-2500.00', overdue: '0.00', dueIn7: '0.00' }),
      ],
    });
    await signedIn();
    await waitFor(() => expect(figures()).toHaveTextContent('₹2,500.00 Cr'));
    const overdue = within(figures()).getByText('Overdue').closest('div');
    expect(overdue).toHaveTextContent('₹0.00');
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
      expect(screen.queryByRole('link', { name: 'View ledger' })).toBeNull();
      expect(screen.queryByRole('link', { name: 'Ledger' })).toBeNull();
      expect(screen.getByRole('link', { name: 'Outstanding' })).toBeInTheDocument();
      expect(screen.getByRole('link', { name: 'Documents' })).toBeInTheDocument();
      cleanup();
    }
  });

  it('accounts sees the ledger in the nav', async () => {
    f.api({ 'GET /account/summary': [summary()] });
    await signedIn(me({ role: 'accounts', firms: [{ ...FIRM_A, role: 'accounts' }] }));
    const nav = screen.getByRole('navigation', { name: 'Account' });
    expect(
      within(nav)
        .getAllByRole('link')
        .map((a) => a.textContent),
    ).toEqual(['Home', 'Outstanding', 'Ledger', 'Documents', 'Your devices']);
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
    expect(screen.queryByRole('region', { name: 'Account summary' })).toBeNull();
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

    // Moving away and back uses the cached figures.
    f.api({ 'GET /account/outstanding': [notSynced] });
    await user.click(screen.getByRole('link', { name: 'Outstanding' }));
    await user.click(screen.getByRole('link', { name: 'Home' }));
    await waitFor(() => expect(figures()).toHaveTextContent('₹1,23,456.78 Dr'));
    expect(f.sent('GET', '/account/summary')).toHaveLength(1);

    f.api({
      'POST /me/firm': [ok({ firm: FIRM_B, role: 'owner' })],
      'GET /me': [ok({ ...two, firm: FIRM_B })],
      'GET /account/summary': [
        summary({ outstanding: '999.00', firm: { name: FIRM_B.name, cardCode: 'C-TEST-2' } }),
      ],
    });
    await user.click(screen.getByRole('button', { name: 'Switch firm' }));
    await user.click(screen.getByRole('button', { name: 'Shree Agencies' }));
    await waitFor(() => expect(figures()).toHaveTextContent('₹999.00 Dr'));
    expect(document.body.textContent).not.toContain('₹1,23,456.78');
    expect(f.sent('GET', '/account/summary')).toHaveLength(2);
  });

  it('cache is cleared on logout', async () => {
    f.api({ 'GET /account/summary': [summary()] });
    const user = await signedIn();
    await waitFor(() => expect(figures()).toHaveTextContent('₹1,23,456.78 Dr'));
    f.api({ 'POST /auth/logout': [noContent] });
    await user.click(screen.getByRole('button', { name: 'Log out' }));
    await screen.findByRole('heading', { name: 'Welcome, partner' });
    cleanup();
    f.api({ 'GET /account/summary': [summary({ outstanding: '10.00' })] });
    await signedIn();
    await waitFor(() => expect(figures()).toHaveTextContent('₹10.00 Dr'));
    expect(f.sent('GET', '/account/summary')).toHaveLength(2);
  });

  it('ledger and documents have a placeholder until they are built', async () => {
    f.api({ 'GET /account/summary': [summary()] });
    const user = await signedIn();
    await user.click(screen.getByRole('link', { name: 'Ledger' }));
    expect(screen.getByRole('heading', { name: 'Ledger' })).toBeInTheDocument();
    expect(screen.getByText('Coming next')).toBeInTheDocument();
    await user.click(screen.getByRole('link', { name: 'Documents' }));
    expect(screen.getByRole('heading', { name: 'Documents' })).toBeInTheDocument();
  });
});
