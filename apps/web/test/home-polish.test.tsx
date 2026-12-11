// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RECENT_PATH, SEARCHES_PATH, type Me, type Role } from '@mygronext/shared';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { App } from '../src/App';
import { clearAccountCache } from '../src/account/useAccountQuery';
import { usage } from '../src/usage';
import {
  FIRM_A,
  PH,
  PID,
  apiError,
  card,
  catHome,
  catList,
  fakeApi,
  held,
  me,
  ok,
  plainCard,
} from './helpers/fake-api';

// Ruling 406 (home polish) on the web: Keep shopping for, recently viewed, skeletons and the band
// search history. Synthetic products, groups and searches only.

const NOW = new Date('2026-11-23T06:00:00.000Z');
const AS_OF = '2026-11-23T05:45:00.000Z';
let f: ReturnType<typeof fakeApi>;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  f = fakeApi();
  usage.wipe();
});
afterEach(() => {
  cleanup();
  clearAccountCache();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

const as = (role: Role): Me => me({ role, firms: [{ ...FIRM_A, role }] });

async function open(hash: string, m: Me = as('owner')) {
  window.history.replaceState(null, '', `/${hash}`);
  f.api({ 'GET /me': [ok(m)] });
  render(<App />);
  await screen.findByRole('banner');
  return userEvent.setup();
}

const bodies = (method: string, path: string): unknown[] =>
  (globalThis.fetch as unknown as Mock).mock.calls
    .filter(
      ([u, i]) =>
        ((i as RequestInit | undefined)?.method ?? 'GET') === method && u === `/v1${path}`,
    )
    .map(([, i]) => JSON.parse(String((i as RequestInit).body ?? '{}')));

const thumb = (n: number, photo = true) => ({
  id: PID(n),
  name: `Thumb product ${n}`,
  photo: photo ? { id: PH(n) } : null,
});

const recent = (over: Record<string, unknown> = {}) =>
  ok({
    data: {
      recentlyViewed: [card(5), card(6)],
      keepShopping: [
        {
          group: { slug: 'laptops', name: 'Laptops' },
          products: [thumb(11), thumb(12), thumb(13), thumb(14, false)],
        },
        { group: { slug: 'monitors', name: 'Monitors' }, products: [thumb(15)] },
      ],
      ...over,
    },
    asOf: AS_OF,
  });

describe('Home: Keep shopping for and Your recently viewed items', () => {
  it('Ruling 433 (point 78): four photos of four products, each in its cell', async () => {
    f.api({
      'GET /catalogue/home': [catHome()],
      [`GET ${RECENT_PATH}`]: [
        recent({
          keepShopping: [
            {
              group: { slug: 'laptops', name: 'Laptops' },
              products: [thumb(11), thumb(12), thumb(13), thumb(14)],
            },
          ],
        }),
      ],
    });
    await open('#');
    const keep = await screen.findByRole('region', { name: 'Keep shopping for' });
    expect(keep.querySelector('.ks-thumbs')).toHaveClass('n-4');
    expect(keep.querySelectorAll('.ks-thumbs img')).toHaveLength(4);
  });

  it('renders both rows: one card per group (opens it, real photos only), and a card rail', async () => {
    f.api({ 'GET /catalogue/home': [catHome()], [`GET ${RECENT_PATH}`]: [recent()] });
    await open('#');
    const keep = await screen.findByRole('region', { name: 'Keep shopping for' });
    const links = within(keep).getAllByRole('link', { name: /^Keep shopping for / });
    expect(links.map((a) => a.getAttribute('href'))).toEqual([
      '#products?group=laptops',
      '#products?group=monitors',
    ]);
    // two groups share the row (owner 24-11: balanced)
    expect(keep.querySelector('.ks-list')).toHaveClass('n-2');
    // the product without a photo is left out: no blank or placeholder tile. Ruling 433 (point
    // 78): three photos are fewer than four, so one photo fills the card
    const imgs = [...(links[0] as HTMLElement).querySelectorAll('img')];
    expect(imgs).toHaveLength(1);
    expect(imgs[0]?.getAttribute('src')).toContain(PH(11));
    expect((links[0] as HTMLElement).querySelectorAll('.ph-box')).toHaveLength(1);
    expect((links[0] as HTMLElement).querySelector('.ks-thumbs')).toHaveClass('n-1');

    const viewed = screen.getByRole('region', { name: 'Your recently viewed items' });
    expect(within(viewed).getAllByRole('listitem')).toHaveLength(2);
    expect(within(viewed).getByText('Nimbus Book 5 i5 16GB 512GB')).toBeInTheDocument();
    expect(viewed).toHaveTextContent('₹54,990');
  });

  it('a role without prices sees no price on a recently viewed card', async () => {
    f.api({
      'GET /catalogue/home': [catHome()],
      [`GET ${RECENT_PATH}`]: [recent({ recentlyViewed: [plainCard(5)] })],
    });
    await open('#', as('viewer'));
    const viewed = await screen.findByRole('region', { name: 'Your recently viewed items' });
    expect(within(viewed).getByText('Nimbus Book 5 i5 16GB 512GB')).toBeInTheDocument();
    expect(viewed.textContent).not.toMatch(/₹/);
  });

  it('renders nothing when both lists are empty', async () => {
    f.api({
      'GET /catalogue/home': [catHome()],
      [`GET ${RECENT_PATH}`]: [recent({ recentlyViewed: [], keepShopping: [] })],
    });
    await open('#');
    await screen.findByRole('region', { name: 'New launches' });
    await waitFor(() => expect(f.sent('GET', RECENT_PATH)).toHaveLength(1));
    expect(screen.queryByRole('region', { name: 'Keep shopping for' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Your recently viewed items' })).toBeNull();
  });

  it('renders nothing at all on a failed read', async () => {
    f.api({
      'GET /catalogue/home': [catHome()],
      [`GET ${RECENT_PATH}`]: [apiError(500, 'internal')],
    });
    await open('#');
    await screen.findByRole('region', { name: 'New launches' });
    await waitFor(() => expect(f.sent('GET', RECENT_PATH)).toHaveLength(1));
    expect(screen.queryByText('Keep shopping for')).toBeNull();
    expect(screen.queryByText('Your recently viewed items')).toBeNull();
  });

  it('opening Home sends a waiting product view first, then reads the rows again', async () => {
    f.api({
      'GET /catalogue/home': [catHome()],
      [`GET ${RECENT_PATH}`]: [recent()],
      'POST /events': [{ status: 204 }],
    });
    usage.record('product_view', PID(5));
    await open('#');
    await screen.findByRole('region', { name: 'Your recently viewed items' });
    // the view went out before the rows were read, so they include it
    const order = (globalThis.fetch as unknown as Mock).mock.calls
      .map(([u]) => String(u))
      .filter((u) => u === '/v1/events' || u === `/v1${RECENT_PATH}`);
    expect(order[0]).toBe('/v1/events');
    expect(usage.pending().filter((e) => e.kind === 'product_view')).toHaveLength(0);
  });
});

describe('skeletons while loading (Ruling 406)', () => {
  it('the Home rails show a rail skeleton until the catalogue answers', async () => {
    const home = held(catHome());
    f.api({ 'GET /catalogue/home': [home.reply] });
    await open('#');
    await waitFor(() => expect(document.querySelector('.sk-rail')).not.toBeNull());
    expect(document.querySelector('.sk-rail')).toHaveAttribute('aria-hidden', 'true');
    home.release();
    await screen.findByRole('region', { name: 'New launches' });
    expect(document.querySelector('.sk-rail')).toBeNull();
  });

  it('a product list shows a grid skeleton while loading', async () => {
    const list = held(catList([card(1)]));
    f.api({
      'GET /catalogue/home': [catHome()],
      'GET /catalogue/products?q=nimbus': [list.reply],
    });
    await open('#products?q=nimbus');
    await waitFor(() => expect(document.querySelector('.sk-grid')).not.toBeNull());
    expect(screen.getAllByText('Loading…').length).toBeGreaterThan(0);
    list.release();
    await screen.findByText('Nimbus Book 1 i5 16GB 512GB');
    expect(document.querySelector('.sk-grid')).toBeNull();
  });

  it('a product page shows its skeleton while loading', async () => {
    const p = held(apiError(404, 'not_found'));
    f.api({ [`GET /catalogue/products/${PID(1)}`]: [p.reply] });
    await open(`#product/${PID(1)}`);
    await waitFor(() => expect(document.querySelector('.sk-page')).not.toBeNull());
    p.release();
    await screen.findByRole('heading', { name: 'Product not found' });
  });

  it('the orders list shows row skeletons while loading', async () => {
    const orders = held(ok({ data: { items: [] }, asOf: AS_OF }));
    f.api({
      'GET /orders': [orders.reply],
      'GET /cart': [
        ok({ data: { lines: [], units: 0, totalInclGst: '0.00', ready: false }, asOf: AS_OF }),
      ],
    });
    await open('#orders', me({ features: { deliveries: false, messages: false, ordering: true } }));
    await waitFor(() => expect(document.querySelector('.sk-orders')).not.toBeNull());
    orders.release();
    await screen.findByText(/has not sent an order request/);
    expect(document.querySelector('.sk-orders')).toBeNull();
  });

  it('Outstanding shows its block skeleton while loading', async () => {
    const o = held(apiError(500, 'internal'));
    f.api({ 'GET /account/outstanding': [o.reply] });
    await open('#outstanding');
    await waitFor(() => expect(document.querySelector('.sk-outstanding')).not.toBeNull());
    expect(screen.getAllByText('Loading…').length).toBeGreaterThan(0);
    o.release();
    await screen.findByText('Your account figures could not be loaded.');
    expect(document.querySelector('.sk-outstanding')).toBeNull();
  });

  it('the blocks pulse with the skeleton tokens, and are still under reduced motion', () => {
    const css = readFileSync(join(__dirname, '../src/account/skeleton.css'), 'utf8');
    expect(css).toMatch(/background:\s*var\(--skel-fill\)/);
    expect(css).toMatch(/animation:[^;]*var\(--skel-pulse\)/);
    expect(css).toMatch(/opacity:\s*0?\.55/);
    const reduced = /@media \(prefers-reduced-motion: reduce\)\s*\{([\s\S]*?)\n\}/.exec(css);
    expect(reduced?.[1]).toMatch(/\.sk\b[^{]*\{\s*animation:\s*none/);
  });
});

describe('band search history (Ruling 406)', () => {
  const history = (recentQ: string[], trending: string[]) =>
    ok({ data: { recent: recentQ, trending }, asOf: AS_OF });
  const box = () => screen.getByRole('searchbox', { name: 'Search products' });
  const panel = () => screen.queryByRole('region', { name: 'Search suggestions' });

  it('shows recent and trending on focus when empty; hidden while typing', async () => {
    f.api({
      'GET /catalogue/home': [catHome()],
      [`GET ${SEARCHES_PATH}`]: [history(['laptop', 'tv 43'], ['air conditioner'])],
    });
    const user = await open('#');
    expect(f.sent('GET', SEARCHES_PATH)).toHaveLength(0);
    await user.click(box());
    const p = await screen.findByRole('region', { name: 'Search suggestions' });
    expect(within(p).getByText('Your recent searches')).toBeInTheDocument();
    expect(within(p).getByRole('button', { name: 'laptop' })).toBeInTheDocument();
    expect(within(p).getByRole('button', { name: 'tv 43' })).toBeInTheDocument();
    expect(within(p).getByText('Trending')).toBeInTheDocument();
    expect(within(p).getByRole('button', { name: 'air conditioner' })).toBeInTheDocument();
    await user.type(box(), 'nim');
    expect(panel()).toBeNull();
    await user.clear(box());
    expect(panel()).not.toBeNull();
    await user.keyboard('{Escape}');
    expect(panel()).toBeNull();
  });

  it('a recent search searches again; the list is re-read after a search', async () => {
    f.api({
      'GET /catalogue/home': [catHome()],
      [`GET ${SEARCHES_PATH}`]: [history(['laptop'], [])],
      'GET /catalogue/products?q=laptop': [catList([card(1)])],
    });
    const user = await open('#');
    await user.click(box());
    const p = await screen.findByRole('region', { name: 'Search suggestions' });
    expect(within(p).queryByText('Trending')).toBeNull();
    await user.click(within(p).getByRole('button', { name: 'laptop' }));
    await waitFor(() => expect(window.location.hash).toBe('#products?q=laptop'));
    await screen.findByText('Nimbus Book 1 i5 16GB 512GB');
    expect(box()).toHaveValue('laptop');
    // back in the box, emptied: the history is read again
    await user.clear(box());
    await screen.findByRole('region', { name: 'Search suggestions' });
    await waitFor(() => expect(f.sent('GET', SEARCHES_PATH)).toHaveLength(2));
  });

  it('× removes one search (POST) and Clear all empties the list (DELETE)', async () => {
    f.api({
      'GET /catalogue/home': [catHome()],
      [`GET ${SEARCHES_PATH}`]: [history(['laptop', 'tv 43'], ['fridge'])],
      [`POST ${SEARCHES_PATH}/remove`]: [history(['tv 43'], ['fridge'])],
      [`DELETE ${SEARCHES_PATH}`]: [history([], ['fridge'])],
    });
    const user = await open('#');
    await user.click(box());
    const p = await screen.findByRole('region', { name: 'Search suggestions' });
    await user.click(within(p).getByRole('button', { name: 'Remove laptop from your searches' }));
    await waitFor(() => expect(within(p).queryByRole('button', { name: 'laptop' })).toBeNull());
    expect(bodies('POST', `${SEARCHES_PATH}/remove`)).toEqual([{ q: 'laptop' }]);
    expect(box()).toHaveFocus();
    await user.click(within(p).getByRole('button', { name: 'Clear all' }));
    await waitFor(() => expect(within(p).queryByText('Your recent searches')).toBeNull());
    expect(f.sent('DELETE', SEARCHES_PATH)).toHaveLength(1);
    expect(within(p).getByRole('button', { name: 'fridge' })).toBeInTheDocument();
  });

  it('a failed remove puts the search back', async () => {
    f.api({
      'GET /catalogue/home': [catHome()],
      [`GET ${SEARCHES_PATH}`]: [history(['laptop'], [])],
      [`POST ${SEARCHES_PATH}/remove`]: [apiError(500, 'internal')],
    });
    const user = await open('#');
    await user.click(box());
    const p = await screen.findByRole('region', { name: 'Search suggestions' });
    await user.click(within(p).getByRole('button', { name: 'Remove laptop from your searches' }));
    await waitFor(() => expect(f.sent('POST', `${SEARCHES_PATH}/remove`)).toHaveLength(1));
    void p;
    const back = await screen.findByRole('region', { name: 'Search suggestions' });
    expect(within(back).getByRole('button', { name: 'laptop' })).toBeInTheDocument();
  });

  it('nothing shows when both lists are empty; arrow keys reach the rows', async () => {
    f.api({
      'GET /catalogue/home': [catHome({ boughtBefore: [] })],
      [`GET ${SEARCHES_PATH}`]: [history([], [])],
    });
    const user = await open('#');
    await user.click(box());
    await waitFor(() => expect(f.sent('GET', SEARCHES_PATH)).toHaveLength(1));
    expect(panel()).toBeNull();
    cleanup();
    clearAccountCache();
    f.api({ [`GET ${SEARCHES_PATH}`]: [history(['laptop', 'tv 43'], [])] });
    const u2 = await open('#');
    await u2.click(box());
    const p = await screen.findByRole('region', { name: 'Search suggestions' });
    fireEvent.keyDown(box(), { key: 'ArrowDown' });
    expect(within(p).getByRole('button', { name: 'laptop' })).toHaveFocus();
    fireEvent.keyDown(document.activeElement as Element, { key: 'ArrowDown' });
    expect(within(p).getByRole('button', { name: 'tv 43' })).toHaveFocus();
    fireEvent.keyDown(document.activeElement as Element, { key: 'ArrowUp' });
    expect(within(p).getByRole('button', { name: 'laptop' })).toHaveFocus();
    void user;
  });
});

describe('Buy again buttons on the Ruling 410 tokens (Ruling 406)', () => {
  const read = (p: string) => readFileSync(join(import.meta.dirname, '../src', p), 'utf8');
  it('Buy again follows the button rule (yellow pill; the order page\'s "Buy all again" white), and its wrapper is never painted as a button', () => {
    const tsx = read('orders/BuyAgain.tsx');
    // review P1 point 49: the order page's one "Buy all again" is the white secondary button
    expect(tsx).toContain("cx('btn act'");
    // The wrapper is `again again-<look>` (again-btn, again-small, again-dd): no button class
    // may share one of those names, or the wrapper is painted as a second button.
    expect(tsx).toContain("look?: 'btn' | 'small' | 'dd'");
    expect(tsx).toContain("cx('again-pill'");
    const css = read('orders/orders.css');
    expect(css).not.toMatch(/\.again-btn\b/);
    const pill = css.slice(
      css.indexOf('.again-pill {'),
      css.indexOf('}', css.indexOf('.again-pill {')),
    );
    // the button rule (Ruling 432): orange only for Send order request
    expect(pill).toContain('background: var(--btn-primary)');
    expect(pill).toContain('color: var(--btn-text)');
  });
});
