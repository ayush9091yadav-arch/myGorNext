// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import { shareGlyph } from '../src/catalogue/ShareButton';
import { PH, PID, catProduct, fakeApi, me, ok } from './helpers/fake-api';

/**
 * Ruling 450 (owner 26-11-2026): Share sends the product's DETAILS and its photo, never a link and
 * never a price, offer or stock; the button sits on the photo's top-right corner, as Amazon's.
 */
let f: ReturnType<typeof fakeApi>;
const PHOTO = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
beforeEach(() => {
  vi.stubGlobal(
    'URL',
    Object.assign(URL, { createObjectURL: () => 'blob:card', revokeObjectURL: () => {} }),
  );
  f = fakeApi();
  // the catalogue photo, behind the session, as the API sends it
  const api = globalThis.fetch;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) =>
      url.includes('/catalogue/photos/')
        ? new Response(PHOTO, { status: 200, headers: { 'content-type': 'image/jpeg' } })
        : api(url, init),
    ),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

const NAME = 'Laptop Nimbus 15-AB12 (Core 3 100U/8Gb/512Gb Ssd/15.6" FHD/Silver)';
const TITLE = 'Nimbus Laptop 15-AB12';
async function open() {
  window.history.replaceState(null, '', `/#product/${PID(1)}`);
  f.api({
    'GET /me': [ok(me())],
    [`GET /catalogue/products/${PID(1)}`]: [
      catProduct({
        name: NAME,
        model: '15-AB12',
        warranty: '1 Year',
        specLine: 'Core 3 · 8 GB · 512 GB · 15.6"',
        specs: [
          { label: 'Processor', value: 'Core 3' },
          { label: 'RAM', value: '8 GB' },
        ],
        photo: { id: PH(1) },
        photos: [{ id: PH(1) }],
        price: { amountInclGst: '64000.00', from: '2026-11-01' },
      }),
    ],
  });
  render(<App />);
  await screen.findByRole('heading', { level: 1, name: NAME });
  return userEvent.setup();
}

const NO_PRICE = /₹|64,?000|MRP|offer|stock|credit|https?:|#product/i;

vi.mock('../src/catalogue/share-card-draw', () => ({
  loadCardAssets: async () => ({ photo: null, logo: null }),
  drawShareCard: () => ({}) as HTMLCanvasElement,
  canvasBlob: async () => new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' }),
}));

describe('share a product: details and photo, never a price (Ruling 450, web)', () => {
  it('the button sits on the photo (top right), 44 px, labelled', async () => {
    await open();
    const media = document.querySelector('.pp-media') as HTMLElement;
    const btn = within(media).getByRole('button', { name: `Share ${TITLE}` });
    expect(btn).toHaveClass('pp-share-btn');
    expect(btn).toHaveAttribute('title', 'Share');
    // not on the brand row any more
    expect(document.querySelector('.pp-brandrow .pp-share')).toBeNull();
  });

  it('the back link reads "Back to …", never a bare "Home"', async () => {
    await open();
    const crumb = document.querySelector('.pp > .crumb') as HTMLElement;
    expect(crumb.textContent).toMatch(/^Back to /);
  });

  it('Share opens the customer-card sheet: the current firm, an editable phone, Share and Download', async () => {
    const u = await open();
    await u.click(screen.getByRole('button', { name: `Share ${TITLE}` }));
    const sheet = await screen.findByRole('dialog', { name: 'Share with your customer' });
    expect(within(sheet).getByText('Store on the card')).toBeInTheDocument();
    expect(within(sheet).getByText('Shree Traders')).toBeInTheDocument();
    const phone = within(sheet).getByLabelText('Phone number on the card');
    expect(phone).toHaveValue('');
    // no phone typed: nothing can be shared yet
    expect(within(sheet).getByRole('button', { name: 'Share' })).toBeDisabled();
    expect(within(sheet).getByRole('button', { name: 'Download' })).toBeDisabled();
    // the card has no price, offer or stock wording anywhere in the sheet
    expect(sheet.textContent).not.toMatch(NO_PRICE);
    await u.click(within(sheet).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('a typed phone is remembered for the firm and shared as a PNG file', async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    const canShare = vi.fn().mockReturnValue(true);
    vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { share, canShare }));
    const u = await open();
    await u.click(screen.getByRole('button', { name: `Share ${TITLE}` }));
    const sheet = await screen.findByRole('dialog');
    const field = within(sheet).getByLabelText('Phone number on the card');
    await u.clear(field);
    await u.type(field, '9825011111');
    const go = within(sheet).getByRole('button', { name: 'Share' });
    await vi.waitFor(() => expect(go).toBeEnabled());
    await u.click(go);
    await vi.waitFor(() => expect(share).toHaveBeenCalledTimes(1));
    const data = share.mock.calls[0]?.[0] as ShareData;
    expect(data.files).toHaveLength(1);
    expect(data.files![0]!.type).toBe('image/png');
    expect(data.files![0]!.name).toBe('Nimbus 15-AB12 card.png');
    expect(data.text).toBeUndefined();
    expect(data.url).toBeUndefined();
    // the phone is kept in memory for this firm: the sheet opens with it again, nothing is stored
    await u.keyboard('{Escape}');
    await u.click(screen.getByRole('button', { name: `Share ${TITLE}` }));
    const again = await screen.findByRole('dialog');
    expect(within(again).getByLabelText<HTMLInputElement>('Phone number on the card').value).toBe(
      '9825011111',
    );
    expect(localStorage.length).toBe(0);
  });

  it('Download saves the PNG through a link', async () => {
    const createObjectURL = vi.fn().mockReturnValue('blob:card');
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() }));
    const clicked: string[] = [];
    const orig = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
      clicked.push(`${this.download}|${this.href}`);
    };
    try {
      const u = await open();
      await u.click(screen.getByRole('button', { name: `Share ${TITLE}` }));
      const sheet = await screen.findByRole('dialog');
      const field = within(sheet).getByLabelText('Phone number on the card');
      await u.clear(field);
      await u.type(field, '98250 11111');
      const dl = within(sheet).getByRole('button', { name: 'Download' });
      await vi.waitFor(() => expect(dl).toBeEnabled());
      await u.click(dl);
      expect(clicked).toEqual(['Nimbus 15-AB12 card.png|blob:card']);
    } finally {
      HTMLAnchorElement.prototype.click = orig;
    }
  });

  it('closing the share sheet of the browser says nothing', async () => {
    const share = vi.fn().mockRejectedValue(new DOMException('closed', 'AbortError'));
    vi.stubGlobal(
      'navigator',
      Object.assign(Object.create(navigator), { share, canShare: () => true }),
    );
    const u = await open();
    await u.click(screen.getByRole('button', { name: `Share ${TITLE}` }));
    const sheet = await screen.findByRole('dialog');
    const field = within(sheet).getByLabelText('Phone number on the card');
    await u.clear(field);
    await u.type(field, '9825011111');
    const go = within(sheet).getByRole('button', { name: 'Share' });
    await vi.waitFor(() => expect(go).toBeEnabled());
    await u.click(go);
    await vi.waitFor(() => expect(share).toHaveBeenCalledTimes(1));
    expect(sheet.querySelector('.sc-msg')?.textContent).toBe('');
  });

  it('the platform share glyph: iOS box-and-arrow on Apple, the Android nodes elsewhere', () => {
    expect(shareGlyph('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)')).toBe('share');
    expect(shareGlyph('Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0)')).toBe('share');
    expect(shareGlyph('Mozilla/5.0 (Linux; Android 15; Pixel 9)')).toBe('share-android');
    expect(shareGlyph('Mozilla/5.0 (Windows NT 10.0; Win64; x64)')).toBe('share-android');
  });
});
