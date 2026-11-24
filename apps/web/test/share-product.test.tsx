// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import { PID, catProduct, fakeApi, me, ok } from './helpers/fake-api';

/** Ruling 426: Share on the product page; the product only, never a price, offer or stock. */
let f: ReturnType<typeof fakeApi>;
beforeEach(() => {
  f = fakeApi();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

const NAME = 'Laptop Nimbus 15-AB12 (Core 3 100U/8Gb/512Gb Ssd/15.6" FHD/Silver)';
async function open() {
  window.history.replaceState(null, '', `/#product/${PID(1)}`);
  f.api({
    'GET /me': [ok(me())],
    [`GET /catalogue/products/${PID(1)}`]: [
      catProduct({
        name: NAME,
        warranty: '1 Year',
        specLine: 'Core 3 · 8 GB · 512 GB · 15.6"',
        price: { amountInclGst: '64000.00', from: '2026-11-01' },
      }),
    ],
  });
  render(<App />);
  await screen.findByRole('heading', { level: 1, name: NAME });
  return userEvent.setup();
}

describe('share a product (Ruling 426, web)', () => {
  it('the share sheet gets the product only: name, brand, specs, warranty, link', async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { share }));
    const u = await open();
    await u.click(screen.getByRole('button', { name: `Share ${NAME}` }));
    expect(share).toHaveBeenCalledTimes(1);
    const { title, text } = share.mock.calls[0]?.[0] as { title: string; text: string };
    expect(title).toBe(NAME);
    expect(text.split('\n')).toEqual([
      NAME,
      expect.stringMatching(/^Nimbus/),
      'Core 3 · 8 GB · 512 GB · 15.6"',
      'Warranty: 1 Year',
      `https://my.gronext.in/#product/${PID(1)}`,
    ]);
    expect(text).not.toMatch(/₹|64,?000|price|offer|stock|credit/i);
  });

  it('no share sheet: the text is copied and "Link copied" shows', async () => {
    vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { share: undefined }));
    // user-event puts its own clipboard on the page's navigator
    const u = await open();
    await u.click(screen.getByRole('button', { name: `Share ${NAME}` }));
    expect(await screen.findByText('Link copied')).toBeInTheDocument();
    const copied = await navigator.clipboard.readText();
    expect(copied).toContain(`https://my.gronext.in/#product/${PID(1)}`);
    expect(copied).not.toMatch(/₹|64,?000/);
  });

  it('closing the share sheet says nothing', async () => {
    const share = vi.fn().mockRejectedValue(new DOMException('closed', 'AbortError'));
    vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { share }));
    const u = await open();
    await u.click(screen.getByRole('button', { name: `Share ${NAME}` }));
    await act(async () => {});
    expect(share).toHaveBeenCalledTimes(1);
    expect(document.querySelector('.pp-share-said')?.textContent).toBe('');
  });
});
