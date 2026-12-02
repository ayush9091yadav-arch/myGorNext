// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { APP_SHORTCUTS, type Me, type Role } from '@mygronext/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import { settle } from './helpers/settle';
import { FIRM_A, apiError, fakeApi, me, ok } from './helpers/fake-api';

// App shortcuts (owner 23-11-2026): the PWA's long-press shortcuts, the same four as the phone.

const NOW = new Date('2026-11-23T06:00:00.000Z');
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

const as = (role: Role, ordering = true): Me =>
  me({
    role,
    firms: [{ ...FIRM_A, role }],
    features: { deliveries: false, messages: false, ordering },
  });
async function open(hash: string, m: Me = as('owner')) {
  window.history.replaceState(null, '', `/${hash}`);
  f.api({ 'GET /me': [ok(m)] });
  render(<App />);
  await screen.findByRole('banner');
  await settle();
}
const nav = () => within(screen.getByRole('navigation', { name: 'Main' }));

describe('manifest.webmanifest shortcuts', () => {
  const manifest = JSON.parse(
    readFileSync(join(import.meta.dirname, '../public/manifest.webmanifest'), 'utf8'),
  ) as { shortcuts?: { name: string; url: string; icons?: { src: string }[] }[] };

  it('the four app shortcuts, opening their hash routes', () => {
    expect(manifest.shortcuts?.map((s) => [s.name, s.url])).toEqual(
      APP_SHORTCUTS.map((s) => [s.title, `/${s.hash}`]),
    );
  });

  it('each has an icon the app already serves', () => {
    for (const s of manifest.shortcuts ?? [])
      expect(s.icons?.map((i) => i.src)).toEqual(['/icon-192.png']);
  });
});

describe('#search', () => {
  it('opens Home with the band search focused', async () => {
    await open('#search');
    expect(nav().getByRole('link', { name: 'Home' })).toHaveAttribute('aria-current', 'page');
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole('searchbox', { name: 'Search products' }),
      ),
    );
  });
});

describe('a shortcut the role may not open', () => {
  it('#orders and #cart open Home for a viewer; #wishlist opens the Wish List', async () => {
    await open('#orders', as('viewer'));
    expect(nav().getByRole('link', { name: 'Home' })).toHaveAttribute('aria-current', 'page');
    window.location.hash = '#cart';
    await waitFor(() =>
      expect(nav().getByRole('link', { name: 'Home' })).toHaveAttribute('aria-current', 'page'),
    );
    f.api({ 'GET /wishlist': [ok({ items: [], saved: [], asOf: NOW.toISOString() })] });
    window.location.hash = '#wishlist';
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Your Wish List' }),
    ).toBeInTheDocument();
  });
});

describe('signed out', () => {
  it('the sign-in page keeps the shortcut route, so it opens after sign-in', async () => {
    window.history.replaceState(null, '', '/#cart');
    f.api({ 'GET /me': [apiError(401, 'unauthenticated')] });
    render(<App />);
    await screen.findByRole('heading', { level: 1 });
    expect(screen.queryByRole('banner')).toBeNull();
    expect(window.location.hash).toBe('#cart');
  });
});
