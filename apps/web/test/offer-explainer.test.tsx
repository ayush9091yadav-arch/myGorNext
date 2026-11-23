// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { type Me, type QueuedUsageEvent, type Role } from '@mygronext/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import { clearAccountCache } from '../src/account/useAccountQuery';
import { drawExplainImage } from '../src/catalogue/OfferExplainer';
import { usage } from '../src/usage';
import {
  FIRM_A,
  OID,
  PID,
  catOffer,
  catProduct,
  fakeApi,
  me,
  offerCard,
  ok,
} from './helpers/fake-api';

/** Ruling 416 on the web: "Explain to customer" from the product page and the offer page. */
const NOW = new Date('2026-11-20T06:00:00.000Z');
let f: ReturnType<typeof fakeApi>;
const kinds = () => usage.pending().map((e: QueuedUsageEvent) => `${e.kind}:${e.subjectId ?? ''}`);

const line = (over: Record<string, unknown> = {}) => ({
  appliesTo: { kind: 'brand' },
  upiCashback: null,
  upiNote: null,
  cardCashback: null,
  cardCashbackPct: null,
  cardLabel: 'Bank cashback',
  emiType: null,
  emiTenures: null,
  banks: 'Axis Bank, HDFC Bank, SBI Card',
  minBill: null,
  slabCashback: null,
  maxAmount: null,
  benefitText: null,
  validTo: '2026-11-30',
  ...over,
});
// HP-style flat slabs, as the demo offer has them.
const SLABS = offerCard(1, {
  brand: { slug: 'hp', name: 'HP' },
  title: 'Welcome Winter Offer',
  validTo: '2026-12-15',
  lines: [
    line({ cardCashback: '1500.00', slabCashback: '1500.00', minBill: '39999.00' }),
    line({ cardCashback: '2500.00', slabCashback: '2500.00', minBill: '59999.00' }),
    line({ cardCashback: '4000.00', slabCashback: '4000.00', minBill: '89999.00' }),
    line({ banks: null, emiType: 'no_cost', emiTenures: '3, 6, 9' }),
  ],
});
const PARTNERS = offerCard(2, {
  title: 'Dealer incentive',
  audience: 'partners',
  lines: [line({ banks: null, benefitText: 'Dealer incentive ₹700 a unit' })],
});
const NLC = '58123.45';
const PRODUCT = { name: 'HP Victus 15 Gaming Laptop', brand: 'HP', offers: [SLABS, PARTNERS] };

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
  vi.restoreAllMocks();
  window.history.replaceState(null, '', '/');
});

const as = (role: Role): Me => me({ role, firms: [{ ...FIRM_A, role }] });

async function open(hash: string, m: Me = me()) {
  window.history.replaceState(null, '', `/${hash}`);
  f.api({ 'GET /me': [ok(m)] });
  render(<App />);
  await screen.findByRole('banner');
  return userEvent.setup();
}

async function openProduct(role: Role) {
  const price = role === 'owner' || role === 'purchaser';
  f.api({
    [`GET /catalogue/products/${PID(1)}`]: [
      catProduct({
        ...PRODUCT,
        ...(price ? { price: { amountInclGst: NLC, from: '2026-11-01' } } : { price: undefined }),
      }),
    ],
  });
  const user = await open(`#product/${PID(1)}`, as(role));
  await user.click(await screen.findByRole('button', { name: 'Explain to customer' }));
  return {
    user,
    dialog: within(await screen.findByRole('dialog', { name: 'Explain to customer' })),
  };
}

const customerText = () => screen.getByRole('article', { name: 'Customer view' }).textContent ?? '';

describe('Ruling 416: Explain to customer (web)', () => {
  it('from the product page: product, brand, plain benefits, validity, terms and the shop', async () => {
    const { dialog } = await openProduct('owner');
    const card = within(dialog.getByRole('article', { name: 'Customer view' }));
    expect(card.getByRole('heading', { name: 'HP Victus 15 Gaming Laptop' })).toBeTruthy();
    expect(customerText()).toContain(
      'Pay with Axis Bank, HDFC Bank or SBI Card: get ₹1,500 cashback on bills from ₹39,999 (₹2,500 from ₹59,999, ₹4,000 from ₹89,999)',
    );
    expect(customerText()).toContain('No-cost EMI for 3, 6 or 9 months on listed bank cards');
    expect(customerText()).toContain('Valid till 30 Nov 2026');
    expect(customerText()).toContain('Offer by HP. Terms by the brand and bank apply.');
    expect(customerText()).toContain('Ask at Shree Traders');
    // A partner-only offer is never shown to the customer.
    expect(customerText()).not.toContain('incentive');
    expect(kinds()).toContain(`offer_explain_view:${OID(1)}`);
    expect(kinds()).not.toContain(`offer_explain_view:${OID(2)}`);
  });

  it('a typed price picks the slab, stays on the page, and is shown only with "Show my price"', async () => {
    const { user, dialog } = await openProduct('owner');
    await user.type(dialog.getByLabelText('Your selling price ₹'), '65,000');
    expect(dialog.getByText('At your price, the customer gets ₹2,500 cashback.')).toBeTruthy();
    expect(customerText()).toContain('For this bill: ₹2,500 cashback');
    expect(customerText()).not.toContain('65,000');
    await user.click(dialog.getByLabelText('Show my price'));
    expect(customerText()).toContain('Our price: ₹65,000');
    await user.click(dialog.getByLabelText('Add my shop name'));
    expect(customerText()).not.toContain('Shree Traders');
    // Never sent anywhere: no request carried it.
    const bodies = (vi.mocked(fetch).mock.calls as [string, RequestInit?][])
      .map(([u, i]) => `${u} ${String(i?.body ?? '')}`)
      .join('\n');
    expect(bodies).not.toMatch(/65,?000/);
  });

  it('no GroNext price and no "Buy for", for every role', async () => {
    for (const role of ['owner', 'purchaser', 'accounts', 'viewer'] as Role[]) {
      const { user, dialog } = await openProduct(role);
      await user.type(dialog.getByLabelText('Your selling price ₹'), '95000');
      await user.click(dialog.getByLabelText('Show my price'));
      const text = screen.getByRole('dialog').textContent ?? '';
      expect(text, role).not.toMatch(/58,123|58123|buy for|net price|effective|you pay/i);
      expect(text, role).toContain('For this bill: ₹4,000 cashback');
      cleanup();
      clearAccountCache();
    }
  });

  it('Copy text puts the WhatsApp text on the clipboard and records a share', async () => {
    const write = vi.fn(async () => {});
    const { user, dialog } = await openProduct('owner');
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: write },
      configurable: true,
    });
    await user.click(dialog.getByRole('button', { name: 'Copy text' }));
    await waitFor(() => expect(write).toHaveBeenCalledTimes(1));
    const text = String((write.mock.calls[0] as unknown[])[0]);
    expect(text.split('\n').slice(0, 2)).toEqual([
      '*HP Victus 15 Gaming Laptop*',
      'Offers from HP:',
    ]);
    expect(text).toContain('Ask at Shree Traders');
    expect(text).not.toMatch(/58,123|At your price/);
    expect(dialog.getByRole('status').textContent).toBe('Copied');
    expect(kinds()).toContain(`offer_explain_share:${OID(1)}`);
  });

  it('Download image draws the same lines on a canvas (no price unless shown) and saves a PNG', async () => {
    const drawn: string[] = [];
    const ctx = new Proxy(
      {
        measureText: (t: string) => ({ width: t.length * 18 }),
        fillText: (t: string) => drawn.push(t),
      },
      { get: (o, k) => (k in o ? o[k as keyof typeof o] : () => {}) },
    );
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
      ctx as unknown as CanvasRenderingContext2D,
    );
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (cb) {
      cb(new Blob(['png'], { type: 'image/png' }));
    });
    const url = vi.fn(() => 'blob:x');
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: url, revokeObjectURL: vi.fn() }));
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    // jsdom loads no images: the photo "fails" at once and the card goes without it.
    vi.stubGlobal(
      'Image',
      class {
        onerror: (() => void) | null = null;
        set src(_: string) {
          setTimeout(() => this.onerror?.(), 0);
        }
      },
    );
    const { dialog } = await openProduct('owner');
    await userEvent.setup().click(dialog.getByRole('button', { name: 'Download image' }));
    await waitFor(() => expect(click).toHaveBeenCalledTimes(1));
    const all = drawn.join(' ');
    expect(all).toContain('HP Victus 15 Gaming Laptop');
    expect(all).toContain('₹1,500 cashback');
    expect(all).toContain('Ask at Shree Traders');
    expect(all).not.toMatch(/58,123|buy for/i);
    expect(kinds()).toContain(`offer_explain_share:${OID(1)}`);
  });

  it('a browser without a canvas says so and offers the text', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    const { user, dialog } = await openProduct('owner');
    await user.click(dialog.getByRole('button', { name: 'Download image' }));
    await waitFor(() =>
      expect(dialog.getByRole('status').textContent).toBe(
        'The image could not be made. Share the text instead.',
      ),
    );
    expect(kinds().filter((k) => k.startsWith('offer_explain_share'))).toEqual([]);
    expect(await drawExplainImage({} as never).catch(() => null)).toBeNull();
  });

  it('from the offer page: the offer title, no product; none on a partner-only offer', async () => {
    f.api({ [`GET /catalogue/offers/${OID(1)}`]: [catOffer()] });
    const user = await open(`#offer/${OID(1)}`);
    await user.click(await screen.findByRole('button', { name: 'Explain to customer' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Explain to customer' }));
    expect(customerText()).toContain('Nimbus festive card cashback 1');
    expect(customerText()).toContain('Pay with Bank One or Bank Two cards: get ₹3,000 cashback');
    expect(dialog.queryByRole('img')).toBeNull();
    await user.click(dialog.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    cleanup();
    f.api({
      [`GET /catalogue/offers/${OID(2)}`]: [catOffer({ id: OID(2), audience: 'partners' })],
    });
    await open(`#offer/${OID(2)}`);
    await screen.findByRole('heading', { name: 'Nimbus festive card cashback 1' });
    expect(screen.queryByRole('button', { name: 'Explain to customer' })).toBeNull();
  });
});
