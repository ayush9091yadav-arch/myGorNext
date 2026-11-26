// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { type Me, type Role } from '@mygronext/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import { clearAccountCache } from '../src/account/useAccountQuery';
import { FIRM_A, fakeApi, held, me, ok } from './helpers/fake-api';

// Ruling 445: Documents and Devices show a skeleton on a first load, not a "Loading…" line.

const NOW = new Date('2026-11-26T06:00:00.000Z');
const AS_OF = '2026-11-26T05:45:00.000Z';
let f: ReturnType<typeof fakeApi>;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  f = fakeApi();
});
afterEach(() => {
  cleanup();
  clearAccountCache();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

const as = (role: Role): Me => me({ role, firms: [{ ...FIRM_A, role }] });
async function open(hash: string) {
  window.history.replaceState(null, '', `/${hash}`);
  f.api({ 'GET /me': [ok(as('owner'))] });
  render(<App />);
  await screen.findByRole('banner');
}

describe('skeletons on the web account pages (Ruling 445)', () => {
  it('Documents shows row placeholders, one "Loading…" status, no old line', async () => {
    const docs = held(ok({ data: { items: [], nextCursor: null }, asOf: AS_OF }));
    f.api({ 'GET /documents?from=2026-04-01&to=2026-11-26': [docs.reply] });
    await open('#documents');
    await waitFor(() => expect(document.querySelector('.sk-table')).not.toBeNull());
    expect(document.querySelector('.sk-table')).toHaveAttribute('aria-hidden', 'true');
    expect(
      screen.getAllByRole('status', { name: '' }).some((e) => e.textContent === 'Loading…'),
    ).toBe(true);
    expect(screen.queryByText('Loading your account figures…')).toBeNull();
    docs.release();
    await waitFor(() => expect(document.querySelector('.sk-table')).toBeNull());
  });

  it('Devices shows row placeholders, not a "Loading…" line', async () => {
    const dev = held(ok({ devices: [] }));
    f.api({ 'GET /me/devices': [dev.reply] });
    await open('#devices');
    await waitFor(() => expect(document.querySelector('.sk-orders')).not.toBeNull());
    expect(document.querySelector('.msg')?.textContent ?? '').not.toBe('Loading…');
    dev.release();
    await screen.findByText('No devices yet.');
    expect(document.querySelector('.sk-orders')).toBeNull();
  });
});
