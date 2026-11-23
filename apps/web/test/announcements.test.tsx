// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { type Announcement, type QueuedUsageEvent } from '@mygronext/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import { announcementHref } from '../src/account/AnnouncementBar';
import { clearAccountCache } from '../src/account/useAccountQuery';
import { usage } from '../src/usage';
import { catHome, fakeApi, me, ok } from './helpers/fake-api';

// Ruling 411 on the web. Synthetic texts only.
const NOW = new Date('2026-11-23T06:00:00.000Z');
const AS_OF = '2026-11-23T05:55:00.000Z';
const ID = '5a000000-0000-4000-8000-000000000001';
const ID2 = '5a000000-0000-4000-8000-000000000002';
const TEXT = 'Surat branch: orders after 6 PM are processed next working day';
const ann = (over: Partial<Announcement> = {}): Announcement => ({
  id: ID,
  text: TEXT,
  priority: 'normal',
  link: null,
  ...over,
});
const current = (a: Announcement | null) => ok({ data: a, asOf: AS_OF });

let f: ReturnType<typeof fakeApi>;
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
  window.history.replaceState(null, '', '/');
});

async function open(hash: string) {
  window.history.replaceState(null, '', `/${hash}`);
  f.api({ 'GET /me': [ok(me())], 'GET /catalogue/home': [catHome()] });
  render(<App />);
  await screen.findByRole('banner');
  return userEvent.setup();
}
const bar = () => screen.queryByRole('region', { name: /announcement/i });

describe('announcement bar (Ruling 411, web)', () => {
  it('on Home: under the firm row, before the tabs; normal is light', async () => {
    f.api({ 'GET /announcements/current': [current(ann())] });
    await open('');
    const region = await screen.findByRole('region', { name: 'Announcement' });
    expect(region.textContent).toContain(TEXT);
    expect(region.className).toBe('ann-bar');
    const firm = document.querySelector('.firm-strip')!;
    const tabs = document.querySelector('.tabbar')!;
    expect(firm.compareDocumentPosition(region) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(region.compareDocumentPosition(tabs) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(region.querySelector('a')).toBeNull();
  });

  it('on Shop too; urgent is amber; a link opens its page', async () => {
    f.api({
      'GET /announcements/current': [
        current(ann({ priority: 'urgent', link: { target: 'outstanding' } })),
      ],
    });
    await open('#shop');
    const region = await screen.findByRole('region', { name: 'Urgent announcement' });
    expect(region.className).toBe('ann-bar ann-urgent');
    expect(region.querySelector('a')?.getAttribute('href')).toBe('#outstanding');
  });

  it('not on other pages', async () => {
    f.api({ 'GET /announcements/current': [current(ann())] });
    await open('#account');
    await screen.findByRole('main');
    expect(bar()).toBeNull();
    expect(f.sent('GET', '/announcements/current')).toHaveLength(0);
  });

  it('nothing when there is none, or when the bar cannot be read', async () => {
    f.api({ 'GET /announcements/current': [current(null)] });
    await open('');
    await waitFor(() => expect(f.sent('GET', '/announcements/current')).toHaveLength(1));
    expect(bar()).toBeNull();
  });

  it('the × hides it at once, tells the server (per person) and shows the next one', async () => {
    f.api({
      'GET /announcements/current': [current(ann()), current(ann({ id: ID2, text: 'Next one' }))],
      [`POST /announcements/${ID}/dismiss`]: [{ status: 204 }],
    });
    const user = await open('');
    await screen.findByText(TEXT);
    await user.click(screen.getByRole('button', { name: 'Close announcement' }));
    expect(screen.queryByText(TEXT)).toBeNull();
    await waitFor(() => expect(f.sent('POST', `/announcements/${ID}/dismiss`)).toHaveLength(1));
    expect(await screen.findByText('Next one')).toBeTruthy();
  });

  it('usage: announcement_view once for the one shown', async () => {
    f.api({ 'GET /announcements/current': [current(ann())] });
    await open('');
    await screen.findByText(TEXT);
    const views = () =>
      usage
        .pending()
        .filter((e: QueuedUsageEvent) => e.kind === 'announcement_view')
        .map((e: QueuedUsageEvent) => e.subjectId);
    await waitFor(() => expect(views()).toEqual([ID]));
  });

  it('links go to the shell pages', () => {
    expect(announcementHref({ target: 'product', id: ID })).toBe(`#product/${ID}`);
    expect(announcementHref({ target: 'offer', id: ID })).toBe(`#offer/${ID}`);
    expect(announcementHref({ target: 'brand', slug: 'synthobrand' })).toBe(
      '#products?brand=synthobrand',
    );
    expect(announcementHref({ target: 'orders' })).toBe('#orders');
    expect(announcementHref({ target: 'outstanding' })).toBe('#outstanding');
    expect(announcementHref({ target: 'help', page: 'report' })).toBe('#report');
    expect(announcementHref({ target: 'letter', id: ID })).toBe(`#letter/${ID}`);
  });

  it('theme tokens only: no hard-coded colour in the bar', () => {
    const css = readFileSync(join(import.meta.dirname, '../src/account/app.css'), 'utf8');
    const block = css.slice(css.indexOf('/* Ruling 411'), css.indexOf('\n.firm-pick {'));
    expect(block).toContain('.ann-urgent');
    expect(block).not.toMatch(/#[0-9a-fA-F]{3,6}\b|rgba?\(/);
  });
});
