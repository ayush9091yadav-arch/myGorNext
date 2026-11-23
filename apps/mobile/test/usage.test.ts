import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  FULL_NOTICE_LINK,
  USAGE_PENDING_KEY,
  USAGE_QUEUE_MAX,
  persistableOffline,
} from '@mygronext/shared';
import { rnMock } from './rn-shim';

vi.mock('react-native', () => ({ ...rnMock(), ScrollView: 'ScrollView' }));
const post = vi.fn();
vi.mock('../src/api/client', () => ({
  ApiError: class ApiError extends Error {
    constructor(
      readonly code: string,
      readonly status = 0,
    ) {
      super(code);
    }
  },
  apiPost: (...a: unknown[]) => post(...a),
}));

const { ApiError } = await import('../src/api/client');
const { queryCache, wipeOffline } = await import('../src/offline/cache');
const u = await import('../src/usage');
const pv = await import('../src/login/PrivacyNoticeView');

const src = (p: string) => readFileSync(join(import.meta.dirname, '../src', p), 'utf8');
const P = '7b000000-0000-4000-8000-000000000001';

beforeEach(async () => {
  post.mockReset();
  await wipeOffline();
  u.usage.wipe();
});
afterEach(() => vi.useRealTimers());

describe('usage events on the phone (Ruling 398)', () => {
  it('offline: events wait with the encrypted saved copies (max 200, oldest dropped), then go', async () => {
    vi.useFakeTimers();
    post.mockRejectedValue(new ApiError('network', 0));
    for (let i = 0; i < USAGE_QUEUE_MAX + 20; i++) {
      vi.advanceTimersByTime(3_000);
      u.usage.record('session_resume');
    }
    u.recordUsage('product_view', P);
    expect(u.usage.size()).toBe(USAGE_QUEUE_MAX);
    // kept under the saved-copies key, which goes to the encrypted file
    expect(persistableOffline(USAGE_PENDING_KEY)).toBe(true);
    expect(queryCache.peek<unknown[]>(USAGE_PENDING_KEY)?.data).toHaveLength(USAGE_QUEUE_MAX);
    await u.usage.flush();
    expect(u.usage.size()).toBe(USAGE_QUEUE_MAX); // still offline: nothing lost
    post.mockReset();
    post.mockResolvedValue(undefined);
    await u.usage.flush();
    expect(u.usage.size()).toBe(0);
    expect(post).toHaveBeenCalledTimes(4); // 4 batches of 50
    expect(post.mock.calls[0]?.[0]).toBe('/events');
    const last = post.mock.calls[3]?.[1] as { events: { kind: string; subjectId?: string }[] };
    expect(last.events.at(-1)).toMatchObject({ kind: 'product_view', subjectId: P });
    expect(queryCache.peek(USAGE_PENDING_KEY)).toBeUndefined();
  });

  it('rate limited: kept; refused: dropped', async () => {
    post.mockRejectedValueOnce(new ApiError('rate_limited', 429));
    expect(await u.sendUsage([{ kind: 'outstanding_view' }])).toBe('retry');
    post.mockRejectedValueOnce(new ApiError('bad_request', 400));
    expect(await u.sendUsage([{ kind: 'outstanding_view' }])).toBe('drop');
  });

  it('log out, a 401 and a firm switch wipe them with the saved copies', async () => {
    u.usage.record('outstanding_view');
    expect(u.usage.size()).toBe(1);
    await wipeOffline();
    expect(u.usage.size()).toBe(0);
    const s = src('session.tsx');
    // signedOut (log out, any 401, no session) and the firm switch both wipe the queue
    expect(s.match(/usage\.wipe\(\);\n\s*void wipeOffline\(\);/g)).toHaveLength(2);
  });

  it('views are recorded by the screens when shown, never by a fetch ahead', () => {
    expect(src('shop/ProductScreen.tsx')).toMatch(/useUsageView\('product_view', id\)/);
    expect(src('shop/prefetch.tsx')).not.toMatch(/usage/i);
    expect(src('shop/ShopScreens.tsx')).toMatch(/useListView\(query\)/);
    expect(src('shop/ShopScreens.tsx')).toMatch(/useUsageView\('category_view', category\)/);
    expect(src('shop/OffersScreens.tsx')).toMatch(/useUsageView\('offer_view', id\)/);
    expect(src('shop/OffersScreens.tsx')).toMatch(/useUsageView\('offer_list_view'\)/);
    expect(src('ordering/OrdersScreen.tsx')).toMatch(/useUsageView\('order_view', id\)/);
    expect(src('account/DocumentDetail.tsx')).toMatch(
      /useUsageView\('document_view', current\.id\)/,
    );
    // Ruling 399: ledger_view is retired; no screen records it.
    expect(src('Home.tsx')).not.toMatch(/ledger_view/);
    expect(src('account/OutstandingScreen.tsx')).toMatch(/useUsageView\('outstanding_view'\)/);
    expect(src('account/NotificationsScreen.tsx')).toMatch(
      /recordUsage\('notification_open', i\.id\)/,
    );
  });
});

describe('privacy copy on the phone (Ruling 398)', () => {
  const text = (node: unknown): string => {
    if (node === null || node === undefined || typeof node === 'boolean') return '';
    if (typeof node === 'string' || typeof node === 'number') return String(node);
    if (Array.isArray(node)) return node.map(text).join('');
    const el = node as { props?: { children?: unknown } };
    return text(el.props?.children);
  };

  it('the consent step links the full notice; no opt-out; no "partner portal"', () => {
    const s = src('login/PrivacyStep.tsx');
    expect(s).toMatch(/FULL_NOTICE_LINK/);
    expect(s).toMatch(/<PrivacyNoticeView onBack=/);
    expect(s).not.toMatch(/partner portal/i);
    expect(s).not.toMatch(/<Switch\b|opt.?out/i);
    expect(FULL_NOTICE_LINK).toBe('Read the full privacy notice');
  });

  it('the full notice shows the owner text with its placeholders', () => {
    const t = text(pv.PrivacyNoticeView({ onBack: () => undefined }));
    expect(t).toContain('myGroNext Privacy Notice');
    expect(t).toContain('cannot be switched off');
    expect(t).toContain('We never sell your information');
    expect(t).toContain('[Name]');
  });
});
