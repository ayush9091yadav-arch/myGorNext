// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BUSY_TEXT, OFFLINE_TEXT, type Me } from '@mygronext/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import { clearAccountCache } from '../src/account/useAccountQuery';
import { settle } from './helpers/settle';
import { FIRM_A, FIRM_B, apiError, catHome, me, ok, type Reply } from './helpers/fake-api';

// Review P1 Part C (Ruling 432): the frame, You, login and errors (points 12, 58, 59, 64, 66,
// and the busy page's Try again). Synthetic data only.

const read = (p: string) => readFileSync(join(import.meta.dirname, '../src', p), 'utf8');
const rule = (css: string, sel: string) => {
  const esc = sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m = css.match(new RegExp(`(?:^|\\n)\\s*${esc}\\s*\\{([^}]*)\\}`));
  expect(m, `${sel} rule`).not.toBeNull();
  return m![1]!;
};

/** A fake `/v1` by pattern: the first route whose pattern matches `METHOD path` answers. */
let routes: [RegExp, Reply][] = [];
let calls: string[] = [];
beforeEach(() => {
  routes = [];
  calls = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit = {}) => {
      const key = `${init.method ?? 'GET'} ${url.replace(/^\/v1/, '')}`;
      calls.push(key);
      const hit = routes.find(([re]) => re.test(key));
      if (!hit) return new Response('', { status: 404 });
      const r = hit[1];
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

const ORDERING = { deliveries: true, messages: true, ordering: true };
const fail = apiError(500, 'internal');

async function open(hash: string, m: Me = me(), more: [RegExp, Reply][] = []) {
  window.history.replaceState(null, '', `/${hash}`);
  routes = [[/^GET \/me$/, ok(m)], ...more];
  render(<App />);
  await screen.findByRole('banner');
  await settle();
  return userEvent.setup();
}

const nav = () => within(screen.getByRole('navigation', { name: 'Main' }));
const band = () => screen.getByRole('banner');
const strip = () => document.querySelector('.firm-strip');
const firmLine = () => document.querySelector('.band-firm');

describe('review P1 point 58: "You", not "Account"', () => {
  it('the tab and the band menu say You; #you and #account open the page', async () => {
    const user = await open('#you');
    expect(nav().getByRole('link', { name: 'You' })).toHaveAttribute('aria-current', 'page');
    expect(nav().queryByRole('link', { name: 'Account' })).toBeNull();
    expect(
      await screen.findByRole('heading', { level: 1, name: /Hello, Partner One/ }),
    ).toBeTruthy();
    // the band's menu (on a computer) is labelled You too
    await user.click(screen.getByRole('button', { name: 'You', hidden: true }));
    const menu = screen.getByRole('list', { name: 'You menu', hidden: true });
    expect(within(menu).getByRole('link', { name: 'You', hidden: true })).toHaveAttribute(
      'href',
      '#account',
    );
    expect(document.body.textContent).not.toMatch(/\bAccount\b/);
  });

  it('on a computer the You tab is hidden (the band menu is the way in); the tab count stays', async () => {
    await open('#');
    const you = nav().getByRole('link', { name: 'You' }).closest('li');
    expect(you).toHaveClass('tab-you');
    expect(nav().getAllByRole('link')).toHaveLength(5);
    const app = read('account/app.css');
    const desk = app.match(/@media \(min-width: 768px\) \{([\s\S]*?)\n\}/);
    expect(desk).not.toBeNull();
    expect(desk![1]).toMatch(/\.tabbar li\.tab-you \{\s*display: none;/);
  });
});

describe('review P1 point 59: the You rows', () => {
  const rows = () =>
    within(screen.getByRole('list', { name: 'Shortcuts' }))
      .getAllByRole('link')
      // owner 27-11: each row also carries a short line under its label (shown on a computer)
      .map((a) => [a.querySelector('.you-label')?.firstChild?.textContent, a.getAttribute('href')]);

  it('owner 28-11: Your orders, Invoices & returns, Wish List, Letters, Schemes, Devices, Report a problem (no Deliveries row, no Message settings)', async () => {
    await open('#account', me({ features: ORDERING }));
    await screen.findByRole('heading', { level: 1, name: /Hello/ });
    expect(rows()).toEqual([
      ['Your orders', '#orders'],
      ['Invoices & returns', '#documents'],
      ['Wish List', '#wishlist'],
      ['Letters', '#letters'],
      // owner 04-12-2026: Schemes for owner and purchaser; no message settings for partners
      ['Schemes', '#schemes'],
      ['Devices', '#devices'],
      ['Report a problem', '#report'],
    ]);
  });

  it('owner 28-11: an Invoices & returns row, but no Call GroNext or Switch firm rows; rows follow the role and features', async () => {
    const two = me({
      role: 'viewer',
      firms: [
        { ...FIRM_A, role: 'viewer' },
        { ...FIRM_B, role: 'owner' },
      ],
    });
    await open('#account', two);
    await screen.findByRole('heading', { level: 1, name: /Hello/ });
    const page = within(screen.getByRole('main'));
    expect(page.queryByRole('link', { name: 'Call GroNext' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Switch firm' })).toBeNull();
    // a viewer reads no orders and no letters; messages are off; documents are listed
    expect(rows().map((r) => r[0])).toEqual([
      'Invoices & returns',
      'Wish List',
      'Devices',
      'Report a problem',
    ]);
  });

  it('owner 28-11 ("do like Amazon"): no Log out row at the bottom of You; it is in the menu and Devices', async () => {
    await open('#account', me({ features: ORDERING }));
    await screen.findByRole('heading', { level: 1, name: /Hello/ });
    expect(document.querySelector('.you-logout')).toBeNull();
    const page = screen.getByRole('region', { name: /Hello/ });
    const outs = within(page).getAllByRole('button', { name: /^Log out$/, hidden: true });
    expect(outs).toHaveLength(1);
    expect(outs[0]?.closest('.devices-out')).not.toBeNull();
    // the band shows it only inside the closed-by-default You & Account menu
    expect(band()).not.toHaveTextContent('Log out');
  });

  it('an old #message-settings link still opens the notifications page (there are no settings any more)', async () => {
    await open('#message-settings', me({ features: ORDERING }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Notifications' })).toBeTruthy();
    expect(document.getElementById('message-settings')).toBeNull();
  });
});

describe('review P1 point 12: the firm strip only where the firm decides', () => {
  it('Home, Cart, Checkout, Orders, Outstanding and Documents show the strip', async () => {
    for (const hash of ['#', '#cart', '#checkout', '#orders', '#outstanding', '#documents']) {
      await open(hash, me({ features: ORDERING }));
      expect(strip(), hash).not.toBeNull();
      expect(strip()).toHaveTextContent(FIRM_A.name);
      expect(firmLine(), hash).toBeNull();
      cleanup();
    }
  });

  it('elsewhere the firm is a 12 px line under the logo, hidden once the page scrolls', async () => {
    for (const hash of ['#shop', '#account', '#wishlist', '#letters', '#notifications']) {
      await open(hash, me({ features: ORDERING }));
      expect(strip(), hash).toBeNull();
      expect(firmLine()).toHaveTextContent(FIRM_A.name);
      cleanup();
    }
    await open('#shop');
    expect(band()).not.toHaveClass('is-scrolled');
    act(() => {
      vi.stubGlobal('scrollY', 120);
      window.dispatchEvent(new Event('scroll'));
    });
    expect(band()).toHaveClass('is-scrolled');
    // back near the top it shows again (hidden past 48 px, shown above 8 px: no flicker)
    act(() => {
      vi.stubGlobal('scrollY', 30);
      window.dispatchEvent(new Event('scroll'));
    });
    expect(band()).toHaveClass('is-scrolled');
    act(() => {
      vi.stubGlobal('scrollY', 0);
      window.dispatchEvent(new Event('scroll'));
    });
    expect(band()).not.toHaveClass('is-scrolled');
    const app = read('account/app.css');
    expect(rule(app, '.band-firm')).toMatch(/font-size:\s*12px/);
    expect(rule(app, '.band.is-scrolled .band-firm')).toMatch(/display:\s*none/);
  });
});

describe('review P1 point 64: one error block', () => {
  const blocks = () => screen.queryAllByText('We could not load this');

  it('Home: the account and the catalogue each keep their box and say so', async () => {
    await open('#', me(), [
      [/^GET \/account\//, fail],
      [/^GET \/catalogue\/home$/, fail],
    ]);
    // Ruling 433 (point 13): the card's skeleton holds the name first; wait for the read
    const acct = await waitFor(() => {
      const r = screen.getByRole('region', { name: 'Total Receivable' });
      expect(r).not.toHaveAttribute('aria-busy');
      return r;
    });
    expect(await within(acct).findByText('We could not load this')).toBeTruthy();
    expect(within(acct).getByText('Your account figures could not be loaded.')).toBeTruthy();
    expect(within(acct).getByRole('button', { name: 'Try again' })).toHaveClass('btn', 'primary');
    const shop = await screen.findByRole('region', { name: 'Shop' });
    expect(within(shop).getByText('We could not load this')).toBeTruthy();
    expect(within(shop).getByText('The catalogue could not be loaded.')).toBeTruthy();
    expect(blocks()).toHaveLength(2);
  });

  it('Try again reads once more and shows the figures', async () => {
    const user = await open('#', me(), [
      [/^GET \/account\/summary$/, fail],
      [/^GET \/catalogue\/home$/, ok(catHome())],
    ]);
    // Ruling 433 (point 13): the card's skeleton holds the name first; wait for the read
    const acct = await waitFor(() => {
      const r = screen.getByRole('region', { name: 'Total Receivable' });
      expect(r).not.toHaveAttribute('aria-busy');
      return r;
    });
    const before = calls.filter((c) => c === 'GET /account/summary').length;
    await user.click(await within(acct).findByRole('button', { name: 'Try again' }));
    await waitFor(() =>
      expect(calls.filter((c) => c === 'GET /account/summary').length).toBe(before + 1),
    );
  });

  it('busy says busy, never the connection', async () => {
    await open('#outstanding', me(), [
      [
        /^GET \/account\//,
        {
          status: 429,
          body: {
            error: {
              code: 'rate_limited',
              message: 'x',
              requestId: 'r',
              details: { retryAfterSeconds: 1 },
            },
          },
        },
      ],
    ]);
    expect(await screen.findByText(BUSY_TEXT)).toBeTruthy();
    expect(screen.getByText('We could not load this')).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/connection/i);
  });

  it('Outstanding, Orders, Documents and a product list use the same block', async () => {
    const pages: [string, RegExp, string][] = [
      ['#outstanding', /^GET \/account\//, 'Your account figures could not be loaded.'],
      ['#orders', /^GET \/orders$/, 'Your orders could not be loaded.'],
      ['#documents', /^GET \/account\//, 'Your account figures could not be loaded.'],
      ['#products?category=IT', /^GET \/catalogue\//, 'The catalogue could not be loaded.'],
    ];
    for (const [hash, re, line] of pages) {
      await open(hash, me({ features: ORDERING }), [[re, fail]]);
      expect(await screen.findByText(line), hash).toBeTruthy();
      const block = screen.getByText('We could not load this').closest('.es');
      expect(block, hash).toHaveClass('es-err');
      expect(within(block as HTMLElement).getByRole('button', { name: 'Try again' })).toHaveClass(
        'primary',
      );
      expect(block!.querySelector('.es-ic')).not.toBeNull();
      cleanup();
      clearAccountCache();
    }
  });

  it('the web says when it is offline, as the phone does', async () => {
    await open('#');
    expect(screen.queryByText(OFFLINE_TEXT)).toBeNull();
    act(() => {
      window.dispatchEvent(new Event('offline'));
    });
    expect(within(band()).getByText(OFFLINE_TEXT)).toBeTruthy();
    act(() => {
      window.dispatchEvent(new Event('online'));
    });
    expect(screen.queryByText(OFFLINE_TEXT)).toBeNull();
    const app = read('account/app.css');
    expect(rule(app, '.offline-bar')).toMatch(/background:\s*var\(--color-note-bg\)/);
  });
});

describe('review P1 point 66: the login button is the standard yellow', () => {
  it('Get code and the other main buttons use --btn-primary, not the logo gold', () => {
    const css = read('login/login.css');
    const main = rule(css, '.btn.primary');
    expect(main).toMatch(/background:\s*var\(--btn-primary\)/);
    expect(main).toMatch(/color:\s*var\(--btn-text\)/);
    expect(main).not.toMatch(/--color-yellow/);
    expect(rule(css, '.btn.primary:not(:disabled):hover')).toMatch(
      /background:\s*var\(--btn-primary-pressed\)/,
    );
  });
});

describe('the busy page: Try again is a standard main button', () => {
  it('sits in the app frame, the yellow pill, full width up to 320 px', async () => {
    routes = [
      [
        /^GET \/me$/,
        {
          status: 429,
          body: {
            error: {
              code: 'rate_limited',
              message: 'x',
              requestId: 'r',
              details: { retryAfterSeconds: 30 },
            },
          },
        },
      ],
    ];
    render(<App />);
    const btn = await screen.findByRole('button', { name: 'Try again' });
    expect(btn).toHaveClass('btn', 'primary');
    expect(btn.closest('.app')).not.toBeNull();
    const app = read('account/app.css');
    const r = rule(app, '.app .busy-main .btn.primary');
    expect(r).toMatch(/width:\s*min\(320px/);
    expect(r).toMatch(/min-height:\s*48px/);
    expect(rule(app, '.app .btn.primary')).toMatch(/background:\s*var\(--btn-primary\)/);
  });
});
