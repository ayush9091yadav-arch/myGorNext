// @vitest-environment jsdom
import { act, cleanup, render, screen, within } from '@testing-library/react';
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

const EXPECTED = [
  `*${TITLE}*`,
  'Brand: Nimbus',
  'Model: 15-AB12',
  'Part number: PN-0001',
  '• Processor: Core 3',
  '• RAM: 8 GB',
  'Warranty: 1 Year',
  '',
  'Shared from myGroNext',
];
const NO_PRICE = /₹|64,?000|price|offer|stock|credit|https?:|#product/i;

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

  it('files supported: one share with the photo file and the details text (no url)', async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    const canShare = vi.fn().mockReturnValue(true);
    vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { share, canShare }));
    const u = await open();
    await u.click(screen.getByRole('button', { name: `Share ${TITLE}` }));
    await vi.waitFor(() => expect(share).toHaveBeenCalledTimes(1));
    const data = share.mock.calls[0]?.[0] as ShareData;
    expect(data.url).toBeUndefined();
    expect(data.title).toBe(TITLE);
    expect(data.text?.split('\n')).toEqual(EXPECTED);
    expect(data.text).not.toMatch(NO_PRICE);
    expect(data.files).toHaveLength(1);
    const file = data.files![0]!;
    expect(file.name).toBe('Nimbus-Laptop-15-AB12.jpg');
    expect(file.type).toBe('image/jpeg');
    expect(vi.mocked(fetch).mock.calls.some(([u]) => String(u).includes(`/photos/${PH(1)}`))).toBe(
      true,
    );
  });

  it('no file sharing: the details are copied and the photo downloaded, with a toast', async () => {
    vi.stubGlobal(
      'navigator',
      Object.assign(Object.create(navigator), { share: undefined, canShare: undefined }),
    );
    const createObjectURL = vi.fn().mockReturnValue('blob:photo');
    const revokeObjectURL = vi.fn();
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL, revokeObjectURL }));
    const clicked: string[] = [];
    const orig = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
      clicked.push(`${this.download}|${this.href}`);
    };
    try {
      const u = await open();
      await u.click(screen.getByRole('button', { name: `Share ${TITLE}` }));
      expect(await screen.findByText('Details copied, photo saved')).toBeInTheDocument();
      const copied = await navigator.clipboard.readText();
      expect(copied.split('\n')).toEqual(EXPECTED);
      expect(copied).not.toMatch(NO_PRICE);
      expect(clicked).toEqual(['Nimbus-Laptop-15-AB12.jpg|blob:photo']);
    } finally {
      HTMLAnchorElement.prototype.click = orig;
    }
  });

  it('the photo cannot be fetched: the text alone is shared', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) =>
        url.includes('/catalogue/photos/')
          ? new Response('', { status: 404 })
          : fetchApi(url, init),
      ),
    );
    const share = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal(
      'navigator',
      Object.assign(Object.create(navigator), { share, canShare: () => true }),
    );
    const u = await open();
    await u.click(screen.getByRole('button', { name: `Share ${TITLE}` }));
    await vi.waitFor(() => expect(share).toHaveBeenCalledTimes(1));
    const data = share.mock.calls[0]?.[0] as ShareData;
    expect(data.files).toBeUndefined();
    expect(data.text?.split('\n')).toEqual(EXPECTED);
  });

  it('closing the share sheet says nothing', async () => {
    const share = vi.fn().mockRejectedValue(new DOMException('closed', 'AbortError'));
    vi.stubGlobal(
      'navigator',
      Object.assign(Object.create(navigator), { share, canShare: () => true }),
    );
    const u = await open();
    await u.click(screen.getByRole('button', { name: `Share ${TITLE}` }));
    await act(async () => {});
    await vi.waitFor(() => expect(share).toHaveBeenCalledTimes(1));
    expect(document.querySelector('.pp-share-said')?.textContent).toBe('');
  });

  it('the platform share glyph: iOS box-and-arrow on Apple, the Android nodes elsewhere', () => {
    expect(shareGlyph('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)')).toBe('share');
    expect(shareGlyph('Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0)')).toBe('share');
    expect(shareGlyph('Mozilla/5.0 (Linux; Android 15; Pixel 9)')).toBe('share-android');
    expect(shareGlyph('Mozilla/5.0 (Windows NT 10.0; Win64; x64)')).toBe('share-android');
  });
});

/** The fake API's fetch, kept before a test swaps in its own. */
let fetchApi: typeof fetch;
beforeEach(() => {
  fetchApi = vi.mocked(globalThis.fetch);
});
