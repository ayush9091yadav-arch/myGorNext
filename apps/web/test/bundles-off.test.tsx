// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { type Me } from '@mygronext/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import {
  CAT_AS_OF,
  PH,
  PID,
  card,
  catHome,
  catList,
  catProduct,
  fakeApi,
  me,
  ok,
} from './helpers/fake-api';

// Ruling 445 (owner 26-11-2026, "no need to show bundle in app / web for prod"): while the API
// sends no bundle data (BUNDLES_ENABLED off, the default), the web draws nothing bundle-related
// and leaves no gap; an order placed with a bundle line still shows it. Synthetic data only.

const NOW = new Date('2026-11-20T06:00:00.000Z');
const OID = '3d000000-0000-4000-8000-000000000001';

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

const OFF = { deliveries: false, messages: false, ordering: true };
const off = (): Me => me({ features: OFF });
const on = (): Me => me({ features: { ...OFF, bundles: true } });

async function open(hash: string, m: Me, cart = cartOf()) {
  window.history.replaceState(null, '', `/${hash}`);
  f.api({ 'GET /me': [ok(m)], 'GET /cart': [cart] });
  render(<App />);
  await screen.findByRole('banner');
  return userEvent.setup();
}

/** A card as the API sends it while bundles are off: no `bundle` key at all. */
const offCard = (n: number, over: Record<string, unknown> = {}) => {
  const { bundle: _b, ...rest } = card(n, over);
  void _b;
  return rest;
};

/** The catalogue home while bundles are off: no `bundles` key. */
const offHome = () => {
  const r = catHome({ newLaunches: [offCard(1, { isNew: true })], boughtBefore: [offCard(3)] });
  const body = r.body as { data: Record<string, unknown> };
  delete body.data['bundles'];
  return r;
};

const cartLine = (over: Record<string, unknown> = {}) => ({
  id: '6f000000-0000-4000-8000-000000000001',
  product: {
    id: PID(1),
    name: 'Nimbus Book 1 i5 16GB 512GB',
    brand: 'Nimbus',
    model: 'NB-1',
    category: 'IT',
    photo: { id: PH(1) },
  },
  units: 1,
  unitPriceInclGst: '54990.00',
  lineTotalInclGst: '54990.00',
  priceWas: null,
  problem: null,
  ...over,
});
const cartOf = (lines: unknown[] = []) =>
  ok({
    data: {
      lines,
      units: lines.length,
      totalInclGst: lines.length ? '54990.00' : '0.00',
      ready: lines.length > 0,
      saved: [],
    },
    asOf: CAT_AS_OF,
  });

const visible = () => document.body.textContent ?? '';

describe('bundles off (Ruling 445)', () => {
  it('Home: no Bundles rail, shortcut or card line, and no empty section', async () => {
    f.api({ 'GET /catalogue/home': [offHome()] });
    await open('#', off());
    await screen.findByRole('region', { name: 'New launches' });
    expect(screen.queryByRole('region', { name: 'Bundles' })).toBeNull();
    expect(visible()).not.toMatch(/bundle/i);
    expect(document.querySelector('a[href*="has=bundle"]')).toBeNull();
  });

  it('Shop: no Bundles link and no category bundle links', async () => {
    f.api({ 'GET /catalogue/home': [offHome()] });
    await open('#shop', off());
    await screen.findByRole('heading', { level: 1, name: 'Shop' });
    expect(visible()).not.toMatch(/bundle/i);
    expect(document.querySelector('a[href*="has=bundle"]')).toBeNull();
  });

  it('the product list has no Bundles filter; with bundles on it has', async () => {
    const LIST = '/catalogue/products?category=IT&group=laptops';
    f.api({ [`GET ${LIST}`]: [catList([offCard(1), offCard(2)])] });
    await open('#products?category=IT&group=laptops', off());
    await screen.findByRole('link', { name: /Nimbus Book 1/ });
    expect(screen.queryByRole('button', { name: 'Bundles' })).toBeNull();
    expect(screen.queryByRole('checkbox', { name: 'Bundles' })).toBeNull();
    expect(visible()).not.toMatch(/bundle/i);
    cleanup();

    f.api({ [`GET ${LIST}`]: [catList([card(1), card(2)])] });
    await open('#products?category=IT&group=laptops', on());
    await screen.findByRole('link', { name: /Nimbus Book 1/ });
    expect(await screen.findByRole('button', { name: 'Bundles' })).toBeInTheDocument();
  });

  it('the product page has no bundle block or Bundle price', async () => {
    const r = catProduct();
    delete (r.body as { data: Record<string, unknown> }).data['bundle'];
    f.api({ [`GET /catalogue/products/${PID(1)}`]: [r] });
    await open(`#product/${PID(1)}`, off());
    await screen.findByRole('heading', { level: 1, name: 'Nimbus Book 1 i5 16GB 512GB' });
    expect(visible()).not.toMatch(/bundle/i);
  });

  it('the cart line has no Bundle line', async () => {
    await open('#cart', off(), cartOf([cartLine()]));
    await screen.findByRole('heading', { level: 1, name: 'Shopping Cart' });
    await screen.findByText(/Nimbus Book 1/);
    expect(visible()).not.toMatch(/bundle/i);
  });

  it('an order placed with a bundle line still shows it (history)', async () => {
    const detail = {
      id: OID,
      ref: 'MG-3D000000',
      state: 'received',
      stateAt: '2026-11-20T05:50:00.000Z',
      createdAt: '2026-11-20T05:50:00.000Z',
      units: 1,
      lineCount: 1,
      totalInclGst: '54990.00',
      placedBy: 'Partner One',
      photos: [{ id: PH(1) }],
      lines: [
        {
          lineNo: 1,
          productId: PID(1),
          itemName: 'Nimbus Book 1 i5 16GB 512GB',
          brand: 'Nimbus',
          units: 1,
          unitPriceInclGst: '54990.00',
          lineTotalInclGst: '54990.00',
          bundle: { addOns: [{ name: 'Laptop bag', units: 1 }] },
          outcome: 'pending',
          approvedUnits: null,
          approvedUnitPriceInclGst: null,
        },
      ],
      shipTo: { name: 'Godown', lines: ['Plot 4, Estate Lane', 'Ahmedabad 380015'] },
      remarks: null,
      partnerRef: null,
      invoices: [],
      requests: [],
      canRequest: true,
      history: [{ state: 'received', at: '2026-11-20T05:50:00.000Z' }],
    };
    f.api({ [`GET /orders/${OID}`]: [ok({ data: detail, asOf: CAT_AS_OF })] });
    await open(`#order/${OID}`, off());
    const main = within(await screen.findByRole('main'));
    expect(await main.findByText('Bundle + Laptop bag')).toBeInTheDocument();
  });
});
