// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Me, Role } from '@mygronext/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import { FIRM_A, card, catList, fakeApi, me, ok } from './helpers/fake-api';

let f: ReturnType<typeof fakeApi>;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-20T06:00:00.000Z'));
  f = fakeApi();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

const as = (role: Role): Me => me({ role, firms: [{ ...FIRM_A, role }] });

async function signedIn(m: Me = me()) {
  f.api({ 'GET /me': [ok(m)] });
  render(<App />);
  await screen.findByRole('banner');
  return userEvent.setup();
}

const nav = () => within(screen.getByRole('navigation', { name: 'Account' }));
const tabs = () =>
  nav()
    .getAllByRole('link')
    .map((a) => a.textContent);

describe('catalogue: shell', () => {
  it('six phone tabs with Shop', async () => {
    await signedIn();
    expect(tabs()).toEqual(['Home', 'Shop', 'Outstanding', 'Ledger', 'Documents', 'Account']);
    expect(nav().getByRole('link', { name: 'Shop' })).toHaveAttribute('href', '#shop');
    cleanup();
    await signedIn(as('viewer'));
    expect(tabs()).toEqual(['Home', 'Shop', 'Outstanding', 'Documents', 'Account']);
  });

  it('band search opens product results and offers the document lookup for numbers', async () => {
    f.api({
      'GET /catalogue/products?q=i5%2016gb%20512': [catList([card(1)])],
      'GET /catalogue/products?q=112446': [catList([], { facets: { brands: [] } })],
    });
    const user = await signedIn();
    const box = screen.getByRole('searchbox', { name: 'Search products' });

    await user.type(box, 'i5 16gb 512');
    expect(screen.queryByRole('button', { name: /Find document/ })).toBeNull();
    await user.keyboard('{Enter}');
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Results for “i5 16gb 512”' }),
    ).toBeInTheDocument();
    expect(await screen.findByRole('link', { name: /Nimbus Book 1 i5/ })).toBeInTheDocument();
    expect(window.location.hash).toBe('#products?q=i5%2016gb%20512');

    // a document-like number: products as usual, plus the document lookup
    await user.clear(box);
    await user.type(box, '112446');
    const offer = screen.getByRole('button', { name: 'Find document 112446' });
    expect(offer).toBeInTheDocument();
    await user.keyboard('{Enter}');
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Results for “112446”' }),
    ).toBeInTheDocument();
    const inPage = within(screen.getByRole('main')).getByRole('button', {
      name: 'Find document 112446',
    });

    f.api({
      'GET /documents?from=2026-04-01&to=2026-11-20&q=112446': [
        ok({ data: { items: [], counts: {} }, asOf: '2026-11-20T05:45:00.000Z' }),
      ],
    });
    await user.click(inPage);
    expect(await screen.findByRole('heading', { level: 1, name: 'Documents' })).toBeInTheDocument();
    expect(screen.getByRole('searchbox', { name: 'Search by number' })).toHaveValue('112446');
  });

  it('the band offer opens Documents straight away', async () => {
    const user = await signedIn();
    await user.type(screen.getByRole('searchbox', { name: 'Search products' }), '1234567');
    await user.click(screen.getByRole('button', { name: 'Find document 1234567' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Documents' })).toBeInTheDocument();
    expect(screen.getByRole('searchbox', { name: 'Search by number' })).toHaveValue('1234567');
    await waitFor(() => expect(window.location.hash).toBe('#documents'));
  });

  it('short numbers and words do not offer the document lookup', async () => {
    const user = await signedIn();
    const box = screen.getByRole('searchbox', { name: 'Search products' });
    for (const t of ['1234', '1234567890123', 'IN112446']) {
      await user.clear(box);
      await user.type(box, t);
      expect(screen.queryByRole('button', { name: /Find document/ })).toBeNull();
    }
  });
});
