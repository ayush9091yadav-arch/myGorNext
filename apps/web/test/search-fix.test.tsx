// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import { catList, fakeApi, me, plainCard } from './helpers/fake-api';

// Ruling 395: "Showing results for ..." over a widened or corrected search.
const NOW = new Date('2026-11-20T06:00:00.000Z');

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

const cards = Array.from({ length: 30 }, (_, i) => plainCard(i + 1));

async function open(hash: string) {
  window.history.replaceState(null, '', `/${hash}`);
  f.api({ 'GET /me': [{ status: 200, body: me({ role: 'viewer' }) }] });
  render(<App />);
  await screen.findByRole('banner');
}

describe('search fix line (Ruling 395)', () => {
  it('a corrected search says what it showed, with "Search instead for" the typed words', async () => {
    f.api({
      'GET /catalogue/products?q=refigerator': [
        catList(cards.slice(0, 25), {
          total: 30,
          nextCursor: 'c1',
          searchFix: { kind: 'corrected', showing: 'refrigerator', original: 'refigerator' },
        }),
      ],
    });
    await open('#products?q=refigerator');
    // Ruling 406: the loading skeleton is a status too; this is the search line's.
    const status = await screen.findByText(
      (_, el) =>
        el?.getAttribute('role') === 'status' && /Showing results/.test(el.textContent ?? ''),
    );
    expect(status).toHaveTextContent('Showing results for refrigerator');
    expect(status.querySelector('b')).toHaveTextContent('refrigerator');
    expect(screen.getByRole('link', { name: 'Search instead for refigerator' })).toHaveAttribute(
      'href',
      '#products?q=refigerator&exact=1',
    );
  });

  it('no line for a search that matched as typed, or one asked for exactly', async () => {
    f.api({
      'GET /catalogue/products?q=laptop': [
        catList(cards.slice(0, 25), { total: 30, nextCursor: 'c1' }),
      ],
      'GET /catalogue/products?q=fridge&exact=1': [
        catList(cards.slice(0, 25), {
          total: 30,
          nextCursor: 'c1',
          searchFix: { kind: 'expanded', showing: 'refrigerator', original: 'fridge' },
        }),
      ],
    });
    await open('#products?q=laptop');
    await screen.findByText('30 items');
    expect(screen.queryByText(/Showing results for/)).toBeNull();
    cleanup();
    await open('#products?q=fridge&exact=1');
    await screen.findByText('30 items');
    expect(screen.queryByText(/Showing results for/)).toBeNull();
  });
});
