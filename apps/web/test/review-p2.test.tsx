// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Me } from '@mygronext/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import { HowToPay } from '../src/account/HowToPay';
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
    const card = screen.getByRole('region', { name: 'Your account, loading' });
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

/** A window of `width` px for matchMedia's min-width queries. */
function widthIs(width: number) {
  vi.stubGlobal('matchMedia', (q: string) => {
    const m = /min-width:\s*(\d+)px/.exec(q);
    const max = /max-width:\s*(\d+)px/.exec(q);
    const matches = m ? width >= Number(m[1]) : max ? width <= Number(max[1]) : false;
    return {
      matches,
      media: q,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      addListener: () => undefined,
      removeListener: () => undefined,
      onchange: null,
      dispatchEvent: () => false,
    };
  });
}

describe('point 23: Grid | List on a computer', () => {
  const list = () =>
    catList([
      card(1, { specLine: 'Core i5 · 16 GB · 512 GB', category: 'IT' }),
      card(2, { category: 'IT' }),
    ]);
  afterEach(() => {
    try {
      window.localStorage.clear();
    } catch {
      // none
    }
  });

  it('from 1024 px: List shows one row per product with the photo, model, specs, price, units and Add; the choice is kept', async () => {
    widthIs(1500);
    const user = await open(
      '#products?category=IT',
      me({ features: { deliveries: true, messages: true, ordering: true } }),
      [
        [/^GET \/catalogue\/products\?/, list()],
        [
          /^GET \/cart$/,
          ok({
            data: { lines: [], units: 0, totalInclGst: '0.00', ready: false, saved: [] },
            asOf: '2026-11-20T05:45:00.000Z',
          }),
        ],
      ],
    );
    const view = await screen.findByRole('group', { name: 'View' });
    expect(within(view).getByRole('button', { name: 'Grid' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await user.click(within(view).getByRole('button', { name: 'List' }));
    const rows = screen.getByRole('list', { name: 'Products' });
    expect(rows).toHaveClass('dense');
    const first = rows.querySelectorAll('li')[0]!;
    expect(first).toHaveTextContent('NB-1');
    expect(first).toHaveTextContent('Core i5 · 16 GB · 512 GB');
    expect(first).toHaveTextContent('₹54,990');
    expect(first.querySelector('img, .ph-box')).not.toBeNull();
    expect(within(first).getByRole('textbox', { name: /^Units of Nimbus Book 1/ })).toHaveValue(
      '1',
    );
    expect(
      within(first).getByRole('button', { name: /^Add Nimbus Book 1 .* to cart$/ }),
    ).toHaveTextContent('Add');
    expect(window.localStorage.getItem('mygronext.listView')).toBe('list');
    cleanup();
    clearAccountCache();
    // the next visit opens on List
    await open('#products?category=IT', me(), [[/^GET \/catalogue\/products\?/, list()]]);
    expect(await screen.findByRole('list', { name: 'Products' })).toHaveClass('dense');
  });

  it('under 1024 px: no toggle, the usual cards (a stored List does not apply)', async () => {
    widthIs(900);
    window.localStorage.setItem('mygronext.listView', 'list');
    await open('#products?category=IT', me(), [[/^GET \/catalogue\/products\?/, list()]]);
    expect(await screen.findByRole('list', { name: 'Products' })).not.toHaveClass('dense');
    expect(screen.queryByRole('group', { name: 'View' })).toBeNull();
  });

  it('storage that throws: the page still works and starts on Grid', async () => {
    widthIs(1500);
    const get = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    const set = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    const user = await open('#products?category=IT', me(), [
      [/^GET \/catalogue\/products\?/, list()],
    ]);
    const view = await screen.findByRole('group', { name: 'View' });
    await user.click(within(view).getByRole('button', { name: 'List' }));
    expect(screen.getByRole('list', { name: 'Products' })).toHaveClass('dense');
    get.mockRestore();
    set.mockRestore();
  });
});

describe('point 60 and 61: You', () => {
  it('no "Your payments" without a cheque in hand; an unnamed device reads Phone app / Browser since its date', async () => {
    const dev = (n: number, over: Record<string, unknown>) => ({
      id: `3d000000-0000-4000-8000-00000000000${n}`,
      label: 'Unknown device',
      city: null,
      createdAt: '2026-11-20T05:00:00.000Z',
      lastUsedAt: '2026-11-24T12:00:00.000Z',
      current: false,
      ...over,
    });
    await open('#you', me(), [
      [
        /^GET \/me\/devices$/,
        ok({
          devices: [
            dev(1, { kind: 'app' }),
            dev(2, { kind: 'browser', createdAt: '2026-11-24T12:07:00.000Z', current: true }),
            dev(3, { label: 'Chrome on Windows', kind: 'browser' }),
          ],
        }),
      ],
      [
        /^GET \/account\/outstanding$/,
        ok({ data: { items: [] }, asOf: '2026-11-20T05:45:00.000Z' }),
      ],
    ]);
    const list = await screen.findByRole('list', { name: 'Signed-in devices' });
    expect(list).toHaveTextContent('Phone app, since 20-11-2026');
    expect(list).toHaveTextContent('Browser, since 24-11-2026');
    expect(list).toHaveTextContent('Chrome on Windows');
    expect(list).not.toHaveTextContent('Unknown device');
    expect(screen.queryByRole('heading', { name: 'Your payments' })).toBeNull();
    expect(screen.queryByText('No cheques waiting to clear')).toBeNull();
  });
});

describe('point 55: "How to pay" (hidden until the data exists)', () => {
  const PAY = {
    virtualAccount: {
      bankName: 'Test Bank',
      accountName: 'GroNext Test Collections',
      accountNumber: 'GRNX0000012345',
      ifsc: 'TEST0001234',
    },
    upiId: 'gronext.test@testbank',
  };

  it('shows each value with Copy, and Copy puts it on the clipboard', async () => {
    const user = userEvent.setup(); // before the stub: it brings its own clipboard
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    render(<HowToPay payTo={PAY} />);
    const card = screen.getByRole('region', { name: 'How to pay' });
    for (const v of [
      'GroNext Test Collections',
      'GRNX0000012345',
      'TEST0001234',
      'Test Bank',
      'gronext.test@testbank',
    ])
      expect(card).toHaveTextContent(v);
    await user.click(within(card).getByRole('button', { name: 'Copy UPI ID' }));
    expect(writeText).toHaveBeenCalledWith('gronext.test@testbank');
    expect(within(card).getByRole('button', { name: 'Copy UPI ID' })).toHaveTextContent('Copied');
    // never a gateway
    expect(card).not.toHaveTextContent(/pay now|gateway/i);
  });

  it('a clipboard that refuses: no crash, the value stays', async () => {
    const user = userEvent.setup();
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: async () => Promise.reject(new Error('denied')) },
      configurable: true,
    });
    render(<HowToPay payTo={{ upiId: 'gronext.test@testbank' }} />);
    await user.click(screen.getByRole('button', { name: 'Copy UPI ID' }));
    expect(screen.getByRole('button', { name: 'Copy UPI ID' })).toHaveTextContent('Copy');
  });

  it('null or empty (what the API sends today): nothing', () => {
    const { container } = render(<HowToPay payTo={null} />);
    expect(container).toBeEmptyDOMElement();
    render(<HowToPay payTo={{}} />);
    expect(screen.queryByRole('region', { name: 'How to pay' })).toBeNull();
  });
});

describe('point 50: one invoice row on Outstanding, Documents and Deliveries', () => {
  it('each page marks the same parts (chip and number, date, status, amount) and only its own extra', () => {
    const parts = ['inv-row', 'inv-doc', 'inv-date', 'inv-status'];
    for (const f of ['account/Outstanding.tsx', 'account/Documents.tsx', 'account/Deliveries.tsx'])
      for (const p of parts) expect(read(f), `${f} ${p}`).toContain(p);
    // the amount on the right where the page has one (the delivery read has no amount)
    expect(read('account/Outstanding.tsx')).toContain('num c-open inv-amt');
    expect(read('account/Documents.tsx')).toContain('num c-open inv-amt');
    expect(read('account/Deliveries.tsx')).not.toContain('inv-amt');
    // own parts: due date (Outstanding), PDF (Documents), the delivery step (Deliveries)
    expect(read('account/Outstanding.tsx')).toMatch(/'c-due inv-own'/);
    expect(read('account/Documents.tsx')).toContain('num c-pdf inv-own');
    expect(read('account/Deliveries.tsx')).toContain('inv-line dlv-facts');
    const css = read('account/app.css');
    expect(css).toMatch(/'doc doc amt'\s+'date status own'/);
  });
});

describe('Switch firm (point 81): the firm name is the control', () => {
  const ID = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
  const SIX = [
    { id: ID(1), name: 'Mehta Infotech', role: 'owner' as const, code: 'C-DEV-0001' },
    { id: ID(2), name: 'Zenith Systems', role: 'owner' as const, code: 'C-DEV-0002' },
    { id: ID(3), name: 'Alpha Peripherals', role: 'owner' as const, code: 'C-DEV-0003' },
    { id: ID(4), name: 'Kiran Traders', role: 'owner' as const },
    { id: ID(5), name: 'Bharat Digital', role: 'owner' as const, code: 'C-DEV-0005' },
    { id: ID(6), name: 'Omkar Agencies', role: 'owner' as const, code: 'C-DEV-0006' },
  ];
  const many = (over: Partial<Me> = {}) =>
    me({
      firm: { id: ID(1), name: 'Mehta Infotech', code: 'C-DEV-0001' },
      firms: SIX,
      features: { deliveries: false, messages: false, ordering: true },
      ...over,
    });
  const cart = (units: number) =>
    ok({
      data: { lines: [], units, totalInclGst: '0.00', ready: false, saved: [] },
      asOf: '2026-11-24T04:30:00.000Z',
    });

  it('one firm: the name only, nothing to tap, no Switch firm on You', async () => {
    await open('#home');
    const line = document.querySelector('.firm-strip .firm-line')!;
    expect(line.tagName).toBe('P');
    expect(line).toHaveTextContent('Shree Traders');
    expect(screen.queryByRole('button', { name: /Choose firm$/ })).toBeNull();
    cleanup();
    await open('#account');
    expect(screen.queryByRole('button', { name: /Switch firm/ })).toBeNull();
  });

  it('"Ordering for:" on Home, "Showing:" on Outstanding; the sheet: current first, A to Z, code under the name, search from six', async () => {
    const user = await open('#outstanding', many(), [[/^GET \/cart$/, cart(0)]]);
    expect(document.querySelector('.firm-strip .firm-line')).toHaveTextContent(
      'Showing:Mehta Infotech',
    );
    cleanup();
    await open('#home', many(), [[/^GET \/cart$/, cart(0)]]);
    const line = screen.getAllByRole('button', { name: /Choose firm$/ })[0]!;
    expect(line).toHaveAccessibleName('Ordering for: Mehta Infotech. Choose firm');
    await user.click(line);
    const sheet = screen.getByRole('dialog', { name: 'Choose firm' });
    const rows = within(sheet)
      .getAllByRole('button')
      .filter((b) => b.classList.contains('fs-row'));
    expect(rows.map((r) => r.querySelector('.fs-row-name')?.textContent)).toEqual([
      'Mehta Infotech',
      'Alpha Peripherals',
      'Bharat Digital',
      'Kiran Traders',
      'Omkar Agencies',
      'Zenith Systems',
    ]);
    expect(rows[0]).toBeDisabled();
    expect(rows[0]).toHaveTextContent('Current');
    expect(rows[0]).toHaveTextContent('C-DEV-0001');
    // no code sent: the name alone, nothing made up
    expect(rows[3]!.querySelector('.fs-row-sub')).toBeNull();
    expect(sheet).not.toHaveTextContent(/Open now/);
    const search = within(sheet).getByRole('searchbox', { name: 'Search your firms' });
    await user.type(search, 'c-dev-0006');
    expect(within(sheet).getAllByRole('button', { name: /Omkar/ })).toHaveLength(1);
    expect(within(sheet).queryByRole('button', { name: /Zenith/ })).toBeNull();
    await user.click(within(sheet).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('with items in the cart it asks first; Stay keeps the firm, Switch switches and says so', async () => {
    const m = many();
    const user = await open('#home', m, [[/^GET \/cart$/, cart(3)]]);
    await waitFor(() => expect(calls.some((c) => c.key === 'GET /cart')).toBe(true));
    await user.click(screen.getAllByRole('button', { name: /Choose firm$/ })[0]!);
    const sheet = screen.getByRole('dialog', { name: 'Choose firm' });
    await user.click(within(sheet).getByRole('button', { name: /Zenith Systems/ }));
    expect(sheet).toHaveTextContent(
      'Your cart has 3 items for Mehta Infotech. They stay saved for that firm. Switch to Zenith Systems?',
    );
    await user.click(within(sheet).getByRole('button', { name: 'Stay' }));
    expect(calls.some((c) => c.key === 'POST /me/firm')).toBe(false);
    await user.click(within(sheet).getByRole('button', { name: /Zenith Systems/ }));
    routes.unshift(
      [/^POST \/me\/firm$/, ok({ firm: { id: ID(2), name: 'Zenith Systems' }, role: 'owner' })],
      [/^GET \/me$/, ok({ ...m, firm: { id: ID(2), name: 'Zenith Systems', code: 'C-DEV-0002' } })],
    );
    await user.click(within(sheet).getByRole('button', { name: 'Switch' }));
    const toast = (await screen.findByText('Now ordering for Zenith Systems')).closest('.fs-toast');
    expect(toast).toHaveTextContent('Now ordering for Zenith Systems');
    expect(toast).toHaveAttribute('role', 'status');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(calls.find((c) => c.key === 'POST /me/firm')?.body).toEqual({ firmId: ID(2) });
  });

  it('a failed switch: the sheet stays and says so', async () => {
    const user = await open('#home', many(), [
      [/^GET \/cart$/, cart(0)],
      [/^POST \/me\/firm$/, { status: 500, body: { code: 'internal', message: 'x' } }],
    ]);
    await user.click(screen.getAllByRole('button', { name: /Choose firm$/ })[0]!);
    await user.click(screen.getByRole('button', { name: /Kiran Traders/ }));
    const sheet = screen.getByRole('dialog', { name: 'Choose firm' });
    expect(await within(sheet).findByRole('alert')).toHaveTextContent(
      'The firm was not switched. Try again.',
    );
  });

  it('You: "Switch firm" above Log out with the current firm under it, opening the same sheet', async () => {
    const user = await open('#account', many(), [[/^GET \/cart$/, cart(0)]]);
    const row = await screen.findByRole('button', { name: /Switch firm/ });
    expect(row).toHaveTextContent('Switch firmMehta Infotech');
    expect(row.nextElementSibling).toHaveTextContent('Log out');
    await user.click(row);
    expect(screen.getByRole('dialog', { name: 'Choose firm' })).toBeInTheDocument();
  });
});
