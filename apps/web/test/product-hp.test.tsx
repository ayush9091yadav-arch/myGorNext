// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { type Me } from '@mygronext/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import { PH, PID, card, catProduct, fakeApi, me, ok } from './helpers/fake-api';

/** HP product content on the product page (owner 07-12-2026): beside our data, never instead. */
const NOW = new Date('2026-12-07T06:00:00.000Z');
const IMG1 = 'https://product-images.www8-hp.com/a.png';
const IMG2 = 'https://product-images.www8-hp.com/b.png';
const DOC = 'https://h20195.www2.hp.com/v2/d.pdf';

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

async function open(hash: string, m: Me = me()) {
  window.history.replaceState(null, '', `/${hash}`);
  f.api({ 'GET /me': [ok(m)] });
  render(<App />);
  await screen.findByRole('banner');
  return userEvent.setup();
}

const row = (n: number) => ({ name: `Spec ${n}`, value: `Value ${n}` });
const hp = (over: Record<string, unknown> = {}) => ({
  sku: '9A1B2EA',
  name: 'HP 250 G10 Notebook PC',
  overview: 'A reliable everyday laptop.',
  ksps: [{ headline: 'Everyday speed', description: 'Quick start-up.' }],
  keySpecs: [],
  specGroups: [
    { group: 'Display', items: Array.from({ length: 6 }, (_, i) => row(i + 1)) },
    { group: 'Memory', items: Array.from({ length: 6 }, (_, i) => row(i + 7)) },
  ],
  inTheBox: 'Laptop, adapter',
  pictures: [{ url: IMG1 }, { url: IMG2 }],
  documents: [{ type: 'Data sheet', title: 'Datasheet', url: DOC }],
  videos: [],
  companions: [card(2, { name: 'HP Wireless Mouse' })],
  ...over,
});

describe('product page with HP content', () => {
  it('shows the overview, selling points, grouped details, documents and Goes well with', async () => {
    f.api({ [`GET /catalogue/products/${PID(1)}`]: [catProduct({ hp: hp() })] });
    const user = await open(`#product/${PID(1)}`);
    await screen.findByRole('heading', { level: 1 });

    const about = await screen.findAllByRole('region', { name: 'About this item' });
    const text = about.map((a) => a.textContent).join(' ');
    expect(text).toContain('A reliable everyday laptop.');
    expect(text).toContain('Everyday speed');
    expect(text).toContain('Laptop, adapter');

    // 12 rows: folded after 8, then all
    const details = screen.getByRole('region', { name: 'Technical details' });
    expect(within(details).getAllByRole('row')).toHaveLength(8);
    await user.click(within(details).getByRole('button', { name: 'Show all 12 details' }));
    expect(within(details).getAllByRole('row')).toHaveLength(12);
    expect(within(details).getByRole('table', { name: 'Memory' })).toBeInTheDocument();

    const link = within(screen.getByRole('region', { name: 'Documents' })).getByRole('link', {
      name: /Datasheet/,
    });
    expect(link).toHaveAttribute('href', DOC);
    expect(link).toHaveAttribute('target', '_blank');
    expect(link.getAttribute('rel')).toContain('noopener');

    const goes = screen.getByRole('region', { name: 'Goes well with' });
    expect(within(goes).getByText('HP Wireless Mouse')).toBeInTheDocument();
  });

  it('HP pictures follow our own photos in the gallery, loaded from the HP link as it is', async () => {
    f.api({ [`GET /catalogue/products/${PID(1)}`]: [catProduct({ hp: hp() })] });
    await open(`#product/${PID(1)}`);
    await screen.findByRole('heading', { level: 1 });
    await waitFor(() => expect(document.querySelectorAll('.gal-thumbs button')).toHaveLength(4));
    const srcs = [...document.querySelectorAll('.gal-track img')].map((i) => i.getAttribute('src'));
    expect(srcs.slice(0, 2).every((s) => s?.includes(PH(1)) || s?.includes(PH(2)))).toBe(true);
    expect(srcs.slice(2)).toEqual([IMG1, IMG2]);
  });

  it('owner 12-12-2026: the rails read the similar match with the product, never the group list first', async () => {
    let release = () => {};
    const held = new Promise<void>((r) => (release = r));
    f.api({
      [`GET /catalogue/products/${PID(1)}`]: [
        { ...catProduct({ hp: hp(), brandSlug: 'nimbus' }), wait: held },
      ],
    });
    await open(`#product/${PID(1)}`);
    // the product read is still on its way: the similar read has already gone out
    await waitFor(() =>
      expect(f.sent('GET', `/catalogue/products/${PID(1)}/similar`)).toHaveLength(1),
    );
    release();
    await screen.findByRole('heading', { level: 1 });
    await waitFor(() => expect(f.sent('GET', '/catalogue/products?brand=nimbus')).toHaveLength(1));
    // the product carries its brand slug: the item group's whole list is not read
    expect(f.sent('GET', '/catalogue/products?group=laptops')).toHaveLength(0);
    // an empty rails block never hides HP's "Goes well with"
    expect(screen.getByRole('region', { name: 'Goes well with' })).toBeInTheDocument();
  });

  it('does not replace our own price, name or warranty', async () => {
    f.api({
      [`GET /catalogue/products/${PID(1)}`]: [
        catProduct({
          hp: hp(),
          price: { amountInclGst: '64000.00', from: '2026-11-01' },
          warranty: '1 year onsite',
        }),
      ],
    });
    await open(`#product/${PID(1)}`);
    expect(await screen.findByRole('heading', { level: 1, name: /Nimbus Book 1/ })).toBeTruthy();
    expect(screen.queryByText('HP 250 G10 Notebook PC')).toBeNull();
    expect(document.body.textContent).toContain('1 year onsite');
    expect(document.body.textContent).toContain('64,000');
  });

  it('without hp the page has none of these sections', async () => {
    f.api({ [`GET /catalogue/products/${PID(1)}`]: [catProduct()] });
    await open(`#product/${PID(1)}`);
    await screen.findByRole('heading', { level: 1 });
    for (const n of ['Technical details', 'Documents', 'Goes well with'])
      expect(screen.queryByRole('region', { name: n })).toBeNull();
    expect(document.querySelectorAll('.gal-thumbs button')).toHaveLength(2);
  });

  it('a sparse hp (only a picture) adds only the picture', async () => {
    f.api({
      [`GET /catalogue/products/${PID(1)}`]: [
        catProduct({
          hp: hp({
            overview: undefined,
            ksps: [],
            specGroups: [],
            inTheBox: undefined,
            documents: [],
            companions: [],
            pictures: [{ url: IMG1 }],
          }),
        }),
      ],
    });
    await open(`#product/${PID(1)}`);
    await screen.findByRole('heading', { level: 1 });
    await waitFor(() => expect(document.querySelectorAll('.gal-thumbs button')).toHaveLength(3));
    for (const n of ['Technical details', 'Documents', 'Goes well with'])
      expect(screen.queryByRole('region', { name: n })).toBeNull();
  });
});
