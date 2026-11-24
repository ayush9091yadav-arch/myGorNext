// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Me } from '@mygronext/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import { clearAccountCache } from '../src/account/useAccountQuery';
import { DEV_DESK_LINES } from '@mygronext/shared';
import { card, catList, me, ok, type Reply } from './helpers/fake-api';

// Review P2 (Ruling 433): the review's P2 points and the Switch firm redesign. Synthetic data only.

const read = (p: string) => readFileSync(join(import.meta.dirname, '../src', p), 'utf8');

/** A reply that never comes (a read still loading). */
const NEVER: Reply = { status: 0 };

/** A fake `/v1` by pattern: the first route whose pattern matches `METHOD path` answers. */
let routes: [RegExp, Reply][] = [];
let calls: { key: string; body: unknown }[] = [];
beforeEach(() => {
  routes = [];
  calls = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit = {}) => {
      const key = `${init.method ?? 'GET'} ${url.replace(/^\/v1/, '')}`;
      calls.push({ key, body: init.body ? JSON.parse(String(init.body)) : undefined });
      const hit = routes.find(([re]) => re.test(key));
      if (!hit) return new Response('', { status: 404 });
      const r = hit[1];
      if (r.status === 0) return new Promise<Response>(() => undefined);
      return new Response(r.body === undefined ? null : JSON.stringify(r.body), {
        status: r.status,
        headers: { 'content-type': 'application/json' },
      });
    }),
  );
});
afterEach(() => {
  cleanup();
  clearAccountCache();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

async function open(hash: string, m: Me = me(), more: [RegExp, Reply][] = []) {
  window.history.replaceState(null, '', `/${hash}`);
  routes = [[/^GET \/me$/, ok(m)], ...more];
  render(<App />);
  await screen.findByRole('banner');
  return userEvent.setup();
}

describe('point 13: the Home skeleton keeps the hero and the account card', () => {
  it('while loading: a hero box of the hero size and the account card as blocks, no loading line', async () => {
    await open('#home', me(), [[/^GET /, NEVER]]);
    await waitFor(() => expect(document.querySelector('.hh-skel')).not.toBeNull());
    const card = screen.getByRole('region', { name: 'Your account' });
    expect(card).toHaveAttribute('aria-busy', 'true');
    expect(card.querySelectorAll('.sk').length).toBeGreaterThan(4);
    // the words are for screen readers only, not a visible line
    expect(screen.getByText('Loading your account figures…')).toHaveClass('sr-only');
    expect(document.querySelector('.acct-loading')).toBeNull();
  });

  it('the hero and its skeleton share one size (the --hero-* tokens)', () => {
    const tokens = read('styles/tokens.css');
    expect(tokens).toMatch(/--hero-ratio-phone: 390 \/ 320;/);
    expect(tokens).toMatch(/--hero-h-wide: 420px;/);
    const css = read('account/home-hero.css');
    expect(css).toMatch(/\.hh-slide a \{[^}]*aspect-ratio: var\(--hero-ratio-phone\)/);
    expect(css).toMatch(/height: var\(--hero-h-wide\);\n\s+padding: 40px/);
    expect(css).toMatch(/\.hh-skel \{[^}]*aspect-ratio: var\(--hero-ratio-phone\)/);
    expect(css).toMatch(/\.hh-skel \{[^}]*height: var\(--hero-h-wide\)/);
  });
});

const desk = (cats: string[], phone: string, name: string) => ({
  categories: cats,
  name,
  named: false,
  line: { label: cats[0] === 'IT' ? 'IT line' : 'CE & SDA line', phone },
});
const IT_DESK = desk(['IT'], DEV_DESK_LINES.it, 'GroNext IT desk');
const CE_DESK = desk(['CE', 'SDA'], DEV_DESK_LINES.ce_sda, 'GroNext CE & SDA desk');
const teamReply = (home = [IT_DESK, CE_DESK]) =>
  ok({
    data: { territory: null, home, byCategory: { IT: IT_DESK, CE: CE_DESK, SDA: CE_DESK } },
    asOf: '2026-11-20T05:45:00.000Z',
  });
const ASK = { price: { amountInclGst: null, from: null } };

describe('point 30: "Ask the price" on a Price on request card', () => {
  it("calls the category's team line; a priced card has none", async () => {
    await open('#products?category=SDA', me(), [
      [/^GET \/catalogue\/products\?/, catList([card(1, { ...ASK, category: 'SDA' }), card(2)])],
      [/^GET \/team$/, teamReply()],
    ]);
    const ask = await screen.findByRole('link', { name: /^Ask the price of Nimbus Book 1/ });
    expect(ask).toHaveAttribute('href', `tel:${DEV_DESK_LINES.ce_sda}`);
    expect(ask).toHaveTextContent('Ask the price');
    expect(screen.getAllByRole('link', { name: /^Ask the price/ })).toHaveLength(1);
  });

  it('no team line for the category and no single firm line: no button', async () => {
    await open('#products?q=nimbus', me(), [
      [/^GET \/catalogue\/products\?/, catList([card(1, { ...ASK, category: 'OTHER' })])],
      [/^GET \/team$/, teamReply()],
    ]);
    await screen.findAllByText('Price on request');
    await waitFor(() => expect(calls.some((c) => c.key === 'GET /team')).toBe(true));
    expect(screen.queryByRole('link', { name: /^Ask the price/ })).toBeNull();
  });
});
