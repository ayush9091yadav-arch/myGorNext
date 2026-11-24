// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Me, Role } from '@mygronext/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import { hrefOf } from '../src/account/Notifications';
import { FIRM_A, fakeApi, me, ok } from './helpers/fake-api';

// Ruling 401: Letters on the web. Every letter, brand and file here is synthetic.
const NOW = new Date('2026-11-23T06:00:00.000Z');
const AS_OF = '2026-11-23T05:45:00.000Z';
const LID = (n: number) => `4e000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const FID = (n: number) => `4f000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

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

const as = (role: Role): Me => me({ role, firms: [{ ...FIRM_A, role }] });

const card = (n: number, over: Record<string, unknown> = {}) => ({
  id: LID(n),
  kind: 'price_change',
  brand: 'Synthobrand',
  brandCode: 'SYB',
  title: `Price change ${n}`,
  letterDate: '2026-11-20',
  validTill: '2026-12-31',
  older: false,
  unread: false,
  ...over,
});
const LIST = ok({
  data: {
    letters: [
      card(1, { unread: true }),
      card(2, {
        kind: 'gronext_scheme',
        brand: null,
        brandCode: null,
        title: 'Winter scheme',
        unread: true,
      }),
      card(3, {
        title: 'Old policy',
        kind: 'policy',
        validTill: '2026-06-30',
        older: true,
        unread: true,
      }),
    ],
    unread: 2,
    kinds: ['price_change', 'gronext_scheme', 'policy'],
    brands: [{ code: 'SYB', name: 'Synthobrand' }],
  },
  asOf: AS_OF,
});
const letter = (files: unknown[]) =>
  ok({
    data: {
      ...card(1),
      note: 'New prices from 1 December.',
      validFrom: '2026-12-01',
      files,
    },
    asOf: AS_OF,
  });

async function open(hash: string, m: Me = me()) {
  window.history.replaceState(null, '', `/${hash}`);
  f.api({ 'GET /me': [ok(m)] });
  render(<App />);
  await screen.findByRole('banner');
  return userEvent.setup();
}

describe('Letters (Ruling 401)', () => {
  it('the list: chips by kind and brand, current and older, an unread dot, a brand tile', async () => {
    f.api({ 'GET /letters': [LIST] });
    const user = await open('#letters', as('purchaser'));
    expect(await screen.findByRole('heading', { name: 'Letters', level: 1 })).toBeInTheDocument();
    const now = await screen.findByRole('region', { name: /Current/ });
    const rows = within(now).getAllByRole('link');
    expect(rows.map((a) => a.getAttribute('href'))).toEqual([
      `#letter/${LID(1)}`,
      `#letter/${LID(2)}`,
    ]);
    expect(rows[0]).toHaveTextContent('SYPrice change 1');
    expect(rows[0]).toHaveTextContent('Valid till 31-12-2026');
    expect(rows[1]).toHaveTextContent('GWinter scheme');
    expect(within(now).getAllByRole('img', { name: 'New' })).toHaveLength(2);
    const old = screen.getByRole('region', { name: /Older/ });
    expect(old).toHaveTextContent('Old policy');
    expect(old).toHaveTextContent('Ended 30-06-2026');
    expect(old).toHaveTextContent('Ended letters stay here for 12 months.');
    // an older letter never shows as new
    expect(within(old).queryByRole('img', { name: 'New' })).toBeNull();
    const chips = screen.getByRole('group', { name: 'Show' });
    expect(
      within(chips)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['All', 'Price change', 'GroNext scheme', 'Policy', 'Synthobrand']);
    await user.click(within(chips).getByRole('button', { name: 'GroNext scheme' }));
    expect(
      within(screen.getByRole('region', { name: /Current/ })).getAllByRole('link'),
    ).toHaveLength(1);
    expect(screen.queryByRole('region', { name: /Older/ })).toBeNull();
    await user.click(within(chips).getByRole('button', { name: 'Synthobrand' }));
    const only = within(screen.getByRole('region', { name: /Current/ })).getAllByRole('link');
    expect(only.map((a) => a.textContent)).toEqual([expect.stringContaining('Price change 1')]);
    // one read of the whole list: the chips filter it here
    expect(f.sent('GET', '/letters')).toHaveLength(1);
  });

  it("Ruling 430: a brand letter's tile is the brand's logo when it has one, else its initials", async () => {
    f.api({
      'GET /letters': [
        ok({
          data: {
            letters: [card(1, { brand: 'HP', brandCode: 'HP' }), card(2)],
            unread: 0,
            kinds: ['price_change'],
            brands: [
              { code: 'HP', name: 'HP' },
              { code: 'SYB', name: 'Synthobrand' },
            ],
          },
          asOf: AS_OF,
        }),
      ],
    });
    await open('#letters', as('purchaser'));
    const now = await screen.findByRole('region', { name: /Current/ });
    const marks = now.querySelectorAll('.lt-mark');
    expect(marks[0]).toHaveClass('is-logo');
    expect(marks[0]?.querySelector('img')?.getAttribute('src')).toMatch(/hp/);
    expect(marks[1]).not.toHaveClass('is-logo');
    expect(marks[1]?.textContent).toBe('SY');
  });

  it('a letter: the note, the PDF on the page, Download; opening it is a letter_view', async () => {
    f.api({
      [`GET /letters/${LID(1)}`]: [
        letter([
          { id: FID(1), name: 'Price list.pdf', type: 'pdf', bytes: 1000 },
          { id: FID(2), name: 'Poster.png', type: 'png', bytes: 500 },
        ]),
      ],
      'POST /events': [{ status: 204 }],
    });
    const user = await open(`#letter/${LID(1)}`, as('owner'));
    expect(await screen.findByRole('heading', { name: 'Price change 1' })).toBeInTheDocument();
    expect(screen.getByText('New prices from 1 December.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Letters' })).toHaveAttribute('href', '#letters');
    const frame = document.querySelector('iframe');
    expect(frame?.getAttribute('src')).toBe(`/v1/letters/${LID(1)}/files/${FID(1)}?as=view`);
    expect(screen.getByRole('button', { name: 'Download' })).toBeInTheDocument();
    // a second file: a picture, shown as an image
    await user.click(screen.getByRole('button', { name: 'Poster.png' }));
    expect(document.querySelector('iframe')).toBeNull();
    expect(screen.getByRole('img', { name: 'Price change 1' })).toHaveAttribute(
      'src',
      `/v1/letters/${LID(1)}/files/${FID(2)}?as=view`,
    );
    const { usage } = await import('../src/usage');
    await usage.flush();
    await waitFor(() => expect(f.sent('POST', '/events').length).toBeGreaterThan(0));
  });

  it('Download fetches the file as a download and saves it', async () => {
    f.api({
      [`GET /letters/${LID(1)}`]: [
        letter([{ id: FID(1), name: 'Price list.pdf', type: 'pdf', bytes: 9 }]),
      ],
      [`GET /letters/${LID(1)}/files/${FID(1)}?as=download`]: [ok({})],
    });
    URL.createObjectURL = vi.fn(() => 'blob:x');
    URL.revokeObjectURL = vi.fn();
    const user = await open(`#letter/${LID(1)}`, as('owner'));
    await user.click(await screen.findByRole('button', { name: 'Download' }));
    await waitFor(() =>
      expect(f.sent('GET', `/letters/${LID(1)}/files/${FID(1)}?as=download`)).toHaveLength(1),
    );
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('Home shows New letters (unread, current) for owner; Account links to Letters', async () => {
    f.api({ 'GET /letters': [LIST] });
    await open('', as('owner'));
    const strip = await screen.findByRole('region', { name: /New letters/ });
    expect(
      within(strip)
        .getAllByRole('link')
        .map((a) => a.getAttribute('href')),
    ).toEqual(['#letters', `#letter/${LID(1)}`, `#letter/${LID(2)}`]);
    expect(strip).not.toHaveTextContent('Old policy');
    cleanup();
    await open('#account', as('owner'));
    expect(await screen.findByRole('link', { name: 'Letters' })).toHaveAttribute(
      'href',
      '#letters',
    );
  });

  it('accounts and viewer: no letters anywhere, and never asked for', async () => {
    for (const role of ['accounts', 'viewer'] as const) {
      f.api({ 'GET /letters': [LIST] });
      await open('#letters', as(role));
      expect(await screen.findByRole('heading', { name: 'Home' })).toBeInTheDocument();
      expect(screen.queryByRole('region', { name: /New letters/ })).toBeNull();
      cleanup();
      await open(`#letter/${LID(1)}`, as(role));
      expect(await screen.findByRole('heading', { name: 'Home' })).toBeInTheDocument();
      cleanup();
      await open('#account', as(role));
      await screen.findByRole('link', { name: 'Report a problem' });
      expect(screen.queryByRole('link', { name: 'Letters' })).toBeNull();
      cleanup();
    }
    expect(f.sent('GET', '/letters')).toHaveLength(0);
  });

  it('a letter notice opens the letter', () => {
    expect(hrefOf({ page: 'letter', id: LID(7) })).toBe(`#letter/${LID(7)}`);
  });
});
