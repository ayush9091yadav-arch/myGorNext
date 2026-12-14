// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RECENT_PATH, productsPath, resolveTeam, type Me, type Role } from '@mygronext/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import {
  CAT_AS_OF,
  FIRM_A,
  PH,
  PID,
  card,
  catList,
  catProduct,
  catSimilar,
  fakeApi,
  me,
  ok,
  plainCard,
} from './helpers/fake-api';

/** Owner 27-11-2026: the product page as amazon.in's (family, highlights, full view, buy box). */
const NOW = new Date('2026-11-27T06:00:00.000Z');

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

const ON = { deliveries: false, messages: false, ordering: true };
const as = (role: Role): Me =>
  me({ role, firms: [{ ...FIRM_A, role }], features: { ...ON, ordering: role !== 'viewer' } });
const EMPTY = { lines: [], units: 0, totalInclGst: '0.00', ready: false, saved: [] };
const EMPTY_CART = ok({ data: EMPTY, asOf: CAT_AS_OF });
async function open(hash: string, m: Me = as('owner')) {
  window.history.replaceState(null, '', `/${hash}`);
  f.api({ 'GET /me': [ok(m)] });
  render(<App />);
  await screen.findByRole('banner');
  return userEvent.setup();
}

const NAME =
  'Laptop Nimbus NX1504FA-A1 (Ryzen 5 40/8Gb/512Gb Ssd/15.6" FHD/W11+Office 2024/Silver)';
const SPECS = [
  { label: 'Processor', value: 'Ryzen 5' },
  { label: 'RAM', value: '8 GB' },
  { label: 'Storage', value: '512 GB' },
  { label: 'Graphics', value: 'Integrated' },
  { label: 'Screen', value: '15.6"' },
];
const fam = (n: number, model: string, spec: string, amount: string | null) =>
  card(n, {
    model,
    specLine: spec,
    name: `Laptop Nimbus ${model} (x/Silver)`,
    ...(amount ? { price: { amountInclGst: amount, from: '2026-11-20' } } : {}),
  });
const FAMILY_PATH = `GET ${productsPath({ group: 'laptops', q: 'NX1504FA' })}`;
const team = () => ok({ data: resolveTeam(null), asOf: CAT_AS_OF });

function product(over: Record<string, unknown> = {}) {
  return catProduct({
    name: NAME,
    model: 'NX1504FA-A1',
    specLine: 'Ryzen 5 · 8 GB · 512 GB · 15.6"',
    specs: SPECS,
    price: { amountInclGst: '72265.00', from: '2026-11-20' },
    ...over,
  });
}

describe('product page as Amazon (owner 27-11)', () => {
  it('other models in this family: a row for what differs, its values in order; this one outlined', async () => {
    f.api({
      'GET /cart': [EMPTY_CART],
      'GET /team': [team()],
      [`GET /catalogue/products/${PID(1)}`]: [product()],
      [FAMILY_PATH]: [
        catList([
          fam(1, 'NX1504FA-A1', 'Ryzen 5 · 8 GB · 512 GB · 15.6"', '72265.00'),
          fam(2, 'NX1504FA-B2', 'Ryzen 5 · 16 GB · 512 GB · 15.6"', '81815.00'),
          fam(3, 'NX1504FA-C3', 'Ryzen 3 · 8 GB · 256 GB · 15.6"', '58896.00'),
          fam(4, 'QX1504VA-Z9', 'Core 3 · 8 GB · 512 GB · 15.6"', '61000.00'),
        ]),
      ],
    });
    await open(`#product/${PID(1)}`);
    const sec = await screen.findByRole('region', { name: /Other models in this family/ });
    const rows = within(sec).getAllByRole('group');
    expect(rows.map((r) => r.textContent)).toEqual([
      'Processor: Ryzen 5Ryzen 3Ryzen 5',
      'Memory: 8 GB8 GB16 GB',
      'Storage: 512 GB256 GB512 GB',
    ]);
    // this value: outlined, not a link; the others link to the model that has them
    const cpu = within(rows[0]!);
    expect(
      cpu.getByText('Ryzen 5', { selector: '.pp-fam-val' }).closest('[aria-current="true"]'),
    ).not.toBeNull();
    expect(cpu.getByRole('link', { name: 'Ryzen 3' })).toHaveAttribute(
      'href',
      `#product/${PID(3)}`,
    );
    // the same-model button that would also change storage is dimmed
    expect(cpu.getByRole('link', { name: 'Ryzen 3' })).toHaveClass('dim');
    expect(within(rows[1]!).getByRole('link', { name: '16 GB' })).not.toHaveClass('dim');
    // no raw model code, no price when several rows (the buy box has it)
    expect(sec).not.toHaveTextContent('NX1504FA');
    expect(sec).not.toHaveTextContent('₹');
    expect(sec).not.toHaveTextContent('QX1504VA');
  });

  it('no family: no buttons and no family read; a role without prices sees no figure under them', async () => {
    f.api({
      [`GET /catalogue/products/${PID(1)}`]: [product({ model: '43QG520' })],
    });
    await open(`#product/${PID(1)}`);
    await screen.findByRole('heading', { level: 1 });
    await new Promise((r) => setTimeout(r, 30));
    expect(screen.queryByRole('region', { name: /Other models in this family/ })).toBeNull();
    expect(f.sent('GET', productsPath({ group: 'laptops', q: '43QG520' }))).toHaveLength(0);

    cleanup();
    const body = product().body as { data: Record<string, unknown>; asOf: string };
    const { price: _p, ...data } = body.data;
    void _p;
    f.api({
      [`GET /catalogue/products/${PID(1)}`]: [ok({ data, asOf: body.asOf })],
      [FAMILY_PATH]: [
        catList([
          plainCard(1, { model: 'NX1504FA-A1', specLine: 'Ryzen 5 · 8 GB' }),
          plainCard(2, { model: 'NX1504FA-B2', specLine: 'Ryzen 5 · 16 GB' }),
        ]),
      ],
    });
    await open(`#product/${PID(1)}`, as('viewer'));
    const sec = await screen.findByRole('region', { name: /Other models in this family/ });
    expect(sec).not.toHaveTextContent('₹');
  });

  it('top highlights from the real specs; About this item folds after 5 with See more', async () => {
    f.api({ [`GET /catalogue/products/${PID(1)}`]: [product()] });
    const user = await open(`#product/${PID(1)}`);
    const hl = await screen.findByRole('region', { name: 'Top highlights' });
    expect(
      within(hl)
        .getAllByRole('listitem')
        .map((li) => li.textContent),
    ).toEqual([
      'Ryzen 5 processor',
      '8 GB RAM',
      '512 GB storage',
      '15.6" screen',
      'Windows 11 + Office 2024',
    ]);
    const about = screen.getByRole('region', { name: 'About this item' });
    expect(within(about).getAllByRole('listitem')).toHaveLength(5);
    const more = within(about).getByRole('button', { name: 'See more' });
    expect(more).toHaveAttribute('aria-expanded', 'false');
    await user.click(more);
    expect(within(about).getAllByRole('listitem')).toHaveLength(6);
    expect(within(about).getByRole('button', { name: 'See less' })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
  });

  it('buy box: quantity, Add to cart, Wish List and the desk line; no Buy now, no stock or MRP', async () => {
    f.api({
      'GET /cart': [EMPTY_CART],
      'GET /team': [team()],
      [`GET /catalogue/products/${PID(1)}`]: [product()],
    });
    await open(`#product/${PID(1)}`);
    await screen.findByRole('heading', { level: 1 });
    const box = document.querySelector('.pp-buy') as HTMLElement;
    const buy = within(box);
    expect(buy.getByRole('combobox', { name: /Quantity/ })).toHaveValue('1');
    // owner 14-12: the price is back in the buy box
    expect(buy.getByRole('region', { name: 'Price' })).toBeInTheDocument();
    expect(buy.getByRole('button', { name: 'Add to cart' })).toBeInTheDocument();
    // the heart lives in the slim top bar now
    expect(
      within(document.querySelector('.pdp-bar') as HTMLElement).getByRole('button', {
        name: /Wish List/,
      }),
    ).toBeInTheDocument();
    const call = await buy.findByRole('link', { name: /Call GroNext/ });
    expect(call).toHaveAttribute('href', 'tel:+917926000000');
    expect(call).toHaveTextContent('+91 79260 00000');
    expect(buy.queryByRole('button', { name: /Buy now/ })).toBeNull();
    expect(document.body.textContent).not.toMatch(
      /MRP|% off|in stock|left in stock|rating|stars?\b(?! energy)/i,
    );
  });

  it('the specifications are one table in their own section under the sheet', async () => {
    f.api({ [`GET /catalogue/products/${PID(1)}`]: [product()] });
    await open(`#product/${PID(1)}`);
    const table = await screen.findByRole('table', { name: 'All specifications' });
    expect(document.querySelector('.pdp-below')!.contains(table)).toBe(true);
    expect(document.querySelector('.pdp-top')!.contains(table)).toBe(false);
    expect(within(table).getByRole('rowheader', { name: 'Processor' })).toBeInTheDocument();
  });

  it('photos: thumbnails and dots for several, none for one; a photo opens the full view', async () => {
    f.api({ [`GET /catalogue/products/${PID(1)}`]: [product()] });
    const user = await open(`#product/${PID(1)}`);
    await screen.findByRole('heading', { level: 1 });
    await waitFor(() => expect(document.querySelectorAll('.gal-thumbs button')).toHaveLength(2));
    expect(document.querySelectorAll('.gal-dots button')).toHaveLength(2);
    await user.click(screen.getByRole('button', { name: 'See full view of photo 2 of 2' }));
    const dlg = await screen.findByRole('dialog', { name: `Photos of ${NAME}` });
    expect(within(dlg).getByRole('img', { name: `${NAME}, photo 2 of 2` })).toBeInTheDocument();
    await user.click(within(dlg).getByRole('button', { name: 'Next photo' }));
    expect(within(dlg).getByRole('img', { name: `${NAME}, photo 1 of 2` })).toBeInTheDocument();
    await user.click(within(dlg).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('one photo: no thumbnails, no dots; the full view link stays', async () => {
    f.api({ [`GET /catalogue/products/${PID(1)}`]: [product({ photos: [{ id: PH(1) }] })] });
    await open(`#product/${PID(1)}`);
    await screen.findByRole('heading', { level: 1 });
    expect(document.querySelector('.gal-thumbs')).toBeNull();
    expect(document.querySelector('.gal-dots')).toBeNull();
    // the link is for a computer (CSS shows it from 768 px); a phone taps the photo
    expect(screen.getByText('Click to see full view').tagName).toBe('BUTTON');
    expect(
      screen.getByRole('button', { name: 'See full view of photo 1 of 1' }),
    ).toBeInTheDocument();
  });

  it('Report an issue with this product opens the report form started with the product', async () => {
    f.api({
      [`GET /catalogue/products/${PID(1)}`]: [product()],
      'GET /issues': [ok({ data: { items: [] }, asOf: CAT_AS_OF })],
    });
    const user = await open(`#product/${PID(1)}`);
    await screen.findByRole('heading', { level: 1 });
    await user.click(screen.getByRole('button', { name: 'Report an issue with this product' }));
    await screen.findByRole('heading', { level: 1, name: 'Report a problem' });
    expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toContain(
      `Product: ${NAME} (model NX1504FA-A1)`,
    );
    await user.click(screen.getByRole('button', { name: 'Back to the product' }));
    await screen.findByRole('heading', { level: 1, name: NAME });
  });

  it('related, more from the brand and recently viewed as carousels (never this product)', async () => {
    f.api({
      [`GET /catalogue/products/${PID(1)}`]: [product()],
      'GET /catalogue/products?group=laptops': [catList([card(1), card(2), card(3)])],
      [`GET /catalogue/products/${PID(1)}/similar`]: [catSimilar([card(2), card(3)])],
      [`GET ${RECENT_PATH}`]: [
        ok({
          data: { recentlyViewed: [card(1), card(5), card(6)], keepShopping: [] },
          asOf: CAT_AS_OF,
        }),
      ],
    });
    await open(`#product/${PID(1)}`);
    const rel = await screen.findByRole('region', { name: 'Products related to this item' });
    expect(within(rel).getAllByRole('listitem').length).toBeGreaterThanOrEqual(2);
    const viewed = await screen.findByRole('region', { name: 'Your recently viewed items' });
    const links = within(viewed)
      .getAllByRole('link')
      .map((a) => a.getAttribute('href'))
      .filter((h) => h?.startsWith('#product/'));
    expect(new Set(links)).toEqual(new Set([`#product/${PID(5)}`, `#product/${PID(6)}`]));
  });

  it('Frequently bought together: Add all opens the Added to cart sheet', async () => {
    f.api({
      'GET /cart': [EMPTY_CART],
      [`GET /catalogue/products/${PID(1)}`]: [
        product({ boughtTogether: [card(2, { name: 'Mouse 2' }), card(3, { name: 'Bag 3' })] }),
      ],
      'POST /cart/lines': [EMPTY_CART],
    });
    const user = await open(`#product/${PID(1)}`);
    const fbt = await screen.findByRole('region', { name: 'Frequently bought together' });
    expect(fbt).toHaveTextContent('Total price: ₹1,82,245 incl. GST');
    await user.click(within(fbt).getByRole('button', { name: 'Add all 3 to cart' }));
    await waitFor(() => expect(f.sent('POST', '/cart/lines')).toHaveLength(3));
  });
});
