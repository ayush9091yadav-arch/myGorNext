// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  FULL_NOTICE_LINK,
  PRIVACY_NOTICE,
  USAGE_PRIVACY_LINE,
  type QueuedUsageEvent,
} from '@mygronext/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import { clearAccountCache } from '../src/account/useAccountQuery';
import { PrivacyStep } from '../src/login/PrivacyStep';
import { sendUsage, usage } from '../src/usage';
import { PID, card, catHome, catList, catProduct, fakeApi, me, ok } from './helpers/fake-api';

/** Ruling 398 on the web: views recorded when a page shows, never from a fetch ahead. */
const NOW = new Date('2026-11-20T06:00:00.000Z');
let f: ReturnType<typeof fakeApi>;
const LAPTOPS = '/catalogue/products?category=IT&group=laptops';
const kinds = () => usage.pending().map((e: QueuedUsageEvent) => `${e.kind}:${e.subjectId ?? ''}`);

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
  f.api({ 'GET /me': [ok(me())] });
  render(<App />);
  await screen.findByRole('banner');
  return userEvent.setup();
}

describe('usage events on the web (Ruling 398)', () => {
  it('a list records its category and group; products fetched ahead are not views; opening one is', async () => {
    const items = [1, 2, 3, 4, 5].map((n) => card(n));
    f.api({ 'GET /catalogue/home': [catHome()], [`GET ${LAPTOPS}`]: [catList(items)] });
    for (const n of [1, 2, 3, 4, 5])
      f.api({ [`GET /catalogue/products/${PID(n)}`]: [catProduct({ id: PID(n) })] });
    const user = await open('#products?category=IT&group=laptops');
    await screen.findByText('Nimbus Book 1 i5 16GB 512GB');
    // four product pages were fetched ahead
    await waitFor(() => expect(f.sent('GET', `/catalogue/products/${PID(4)}`)).toHaveLength(1));
    expect(kinds()).toEqual(['session_resume:', 'category_view:IT', 'group_view:laptops']);
    await user.click(screen.getAllByText('Nimbus Book 2 i5 16GB 512GB')[0] as HTMLElement);
    await waitFor(() => expect(kinds()).toContain(`product_view:${PID(2)}`));
    expect(kinds().filter((k) => k.startsWith('product_view'))).toHaveLength(1);
  });

  it('events go in one batch to POST /v1/events; log out and a firm switch wipe them', async () => {
    f.api({ 'POST /events': [{ status: 204 }] });
    usage.record('offer_list_view');
    usage.record('outstanding_view');
    await usage.flush();
    expect(f.sent('POST', '/events')).toHaveLength(1);
    expect(usage.size()).toBe(0);
    usage.record('outstanding_view');
    clearAccountCache(); // log out and firm switch both clear it
    expect(usage.size()).toBe(0);
  });

  it('offline or rate limited: kept for later; refused: dropped', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new TypeError('offline'))),
    );
    expect(await sendUsage([{ kind: 'outstanding_view' }])).toBe('retry');
    f = fakeApi();
    f.api({
      'POST /events': [
        {
          status: 429,
          body: { error: { code: 'rate_limited', message: 'x', requestId: 'r-1234567' } },
        },
      ],
    });
    expect(await sendUsage([{ kind: 'outstanding_view' }])).toBe('retry');
    f.api({
      'POST /events': [
        {
          status: 400,
          body: { error: { code: 'bad_request', message: 'x', requestId: 'r-1234567' } },
        },
      ],
    });
    expect(await sendUsage([{ kind: 'outstanding_view' }])).toBe('drop');
  });
});

describe('privacy copy (Ruling 398)', () => {
  it('the consent step says what is recorded and links the full notice; no opt-out', async () => {
    const onAccept = vi.fn(() => Promise.resolve());
    const user = userEvent.setup();
    render(<PrivacyStep privacy={PRIVACY_NOTICE} error="" onAccept={onAccept} />);
    expect(screen.getByText(USAGE_PRIVACY_LINE)).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/partner portal|opt.?out|turn off/i);
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.queryByRole('switch')).toBeNull();
    await user.click(screen.getByRole('button', { name: FULL_NOTICE_LINK }));
    expect(
      screen.getByRole('heading', { level: 1, name: 'myGroNext Privacy Notice' }),
    ).toBeInTheDocument();
    expect(screen.getByText(/cannot be switched off/)).toBeInTheDocument();
    expect(screen.getByText(/\[Name\]/)).toBeInTheDocument();
    expect(onAccept).not.toHaveBeenCalled();
    await user.click(screen.getAllByRole('button', { name: 'Back' })[0] as HTMLElement);
    await user.click(screen.getByRole('button', { name: 'I agree' }));
    expect(onAccept).toHaveBeenCalledWith(PRIVACY_NOTICE.version);
  });
});
