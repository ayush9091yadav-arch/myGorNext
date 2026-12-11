import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement, type ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { persistableOffline, type Announcement } from '@mygronext/shared';
import { t } from '@mygronext/ui';
import { rnMock } from './rn-shim';

vi.mock('react-native', () => ({ ...rnMock(), Modal: 'Modal', ScrollView: 'ScrollView' }));
vi.mock('react-native-svg', () => ({
  default: 'Svg',
  Path: 'Path',
  Rect: 'Rect',
  Circle: 'Circle',
}));
vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
vi.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'W',
  getItemAsync: async () => null,
  setItemAsync: async () => undefined,
  deleteItemAsync: async () => undefined,
}));
const api = vi.hoisted(() => ({ request: vi.fn(), apiGet: vi.fn(), apiPost: vi.fn() }));
vi.mock('../src/api/client', () => {
  class ApiError extends Error {
    constructor(
      readonly code: string,
      readonly status: number,
    ) {
      super(code);
    }
  }
  return { ...api, ApiError, PORTAL_ORIGIN: 'https://my.gronext.in' };
});

const bar = await import('../src/home/AnnouncementBar');

interface El {
  type: unknown;
  props: Record<string, unknown> & { children?: unknown };
}
function expand(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(expand);
  if (!node || typeof node !== 'object' || !('props' in node)) return node;
  const el = node as El;
  if (typeof el.type === 'function') return expand((el.type as (p: object) => unknown)(el.props));
  return { ...el, props: { ...el.props, children: expand(el.props.children) } };
}
function all(node: unknown, out: El[] = []): El[] {
  if (Array.isArray(node)) node.forEach((n) => all(n, out));
  else if (node && typeof node === 'object' && 'props' in node) {
    out.push(node as El);
    all((node as El).props.children, out);
  }
  return out;
}
const textOf = (node: unknown): string => {
  const parts: string[] = [];
  const go = (n: unknown) => {
    if (typeof n === 'string' || typeof n === 'number') parts.push(String(n));
    else if (Array.isArray(n)) n.forEach(go);
    else if (n && typeof n === 'object' && 'props' in n) go((n as El).props.children);
  };
  go(node);
  return parts.join('');
};
const render = (props: object): unknown =>
  expand(createElement(bar.AnnouncementBarView as never, props as never) as ReactElement);
const buttons = (tree: unknown) =>
  all(tree).filter((e) => e.props['accessibilityRole'] === 'button');
const flat = (style: unknown): Record<string, unknown> =>
  Object.assign({}, ...([style].flat(3).filter(Boolean) as object[]));

// Ruling 411 on the phone. Synthetic texts only.
const ID = '0b8f2a9e-3c1d-4e5f-8a7b-1c2d3e4f5a6b';
const item = (over: Partial<Announcement> = {}): Announcement => ({
  id: ID,
  text: 'Surat branch: orders after 6 PM are processed next working day',
  priority: 'normal',
  link: null,
  ...over,
});

describe('announcement bar (Ruling 411, phone)', () => {
  it('nothing when there is no announcement', () => {
    expect(render({ item: null, onClose: vi.fn() })).toBeNull();
  });

  it('normal is light, urgent amber with a red bell (theme tokens only)', () => {
    const normal = all(render({ item: item(), onClose: vi.fn() }))[0]!;
    expect(flat(normal.props['style'])['backgroundColor']).toBe(t.tile);
    const urgentTree = render({ item: item({ priority: 'urgent' }), onClose: vi.fn() });
    const urgent = all(urgentTree)[0]!;
    expect(flat(urgent.props['style'])['backgroundColor']).toBe(t.amber100);
    expect(textOf(urgentTree)).toContain('orders after 6 PM');
    const src = readFileSync(join(import.meta.dirname, '../src/home/AnnouncementBar.tsx'), 'utf8');
    expect(src).not.toMatch(/#[0-9a-fA-F]{3,6}\b/);
  });

  it('a tap opens the link; without a link (or a handler) the text is not a button', () => {
    const onOpen = vi.fn();
    const link = { target: 'orders' as const };
    const linked = render({ item: item({ link }), onOpen, onClose: vi.fn() });
    const open = buttons(linked).find((b) =>
      /\. Open$/.test(String(b.props['accessibilityLabel'])),
    );
    (open?.props['onPress'] as () => void)();
    expect(onOpen).toHaveBeenCalledWith(link);
    const plain = render({ item: item(), onOpen, onClose: vi.fn() });
    expect(buttons(plain).map((b) => b.props['accessibilityLabel'])).toEqual([
      'Close announcement',
    ]);
    const noHandler = render({ item: item({ link }), onClose: vi.fn() });
    expect(buttons(noHandler).map((b) => b.props['accessibilityLabel'])).toEqual([
      'Close announcement',
    ]);
  });

  it('H1 (UX review 09-12-2026): the text opens the full notice; a link stays a link', () => {
    const onOpen = vi.fn();
    const onMore = vi.fn();
    const link = { target: 'orders' as const };
    const long = item({
      link,
      text: 'Ahmedabad warehouse closed on Sunday 13 December. Orders after 6 PM go out next working day.',
    });
    const tree = render({ item: long, onOpen, onClose: vi.fn(), onMore });
    const more = buttons(tree).find((b) =>
      /Read the full notice$/.test(String(b.props['accessibilityLabel'])),
    );
    (more?.props['onPress'] as () => void)();
    expect(onMore).toHaveBeenCalledTimes(1);
    expect(onOpen).not.toHaveBeenCalled();
    const go = buttons(tree).find((b) => /\. Open$/.test(String(b.props['accessibilityLabel'])));
    (go?.props['onPress'] as () => void)();
    expect(onOpen).toHaveBeenCalledWith(link);
    // the sheet: the whole text, the link as a button that also closes the sheet
    const onClose = vi.fn();
    const sheet = expand(
      createElement(bar.AnnouncementSheetView as never, { item: long, onOpen, onClose } as never),
    );
    expect(textOf(sheet)).toContain('go out next working day.');
    expect(textOf(sheet)).toContain('Go to Your orders');
    expect(bar.linkLabel({ target: 'letter', ref: 'L1' } as never)).toBe('Read the letter');
  });

  it('the × closes it', () => {
    const onClose = vi.fn();
    const tree = render({ item: item(), onClose });
    (
      buttons(tree).find((b) => b.props['accessibilityLabel'] === 'Close announcement')?.props[
        'onPress'
      ] as () => void
    )();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('the × is sent to the server (per person, so the web agrees)', async () => {
    api.request.mockResolvedValueOnce(undefined);
    await bar.dismissAnnouncement(ID);
    expect(api.request).toHaveBeenCalledWith(
      'POST',
      `/announcements/${ID}/dismiss`,
      expect.anything(),
      {},
    );
  });

  it('kept offline (Ruling 396) and polled every 5 minutes', () => {
    expect(persistableOffline('/announcements/current')).toBe(true);
    expect(bar.ANNOUNCEMENT_POLL_MS).toBe(5 * 60_000);
  });

  it('placement: search band first, then the firm line (Ruling 433), then the bar; on Home and Shop only', () => {
    const home = readFileSync(join(import.meta.dirname, '../src/Home.tsx'), 'utf8');
    const search = home.indexOf('<ShopSearch');
    const deliver = home.indexOf('<OrderingForRow');
    const ann = home.indexOf('<AnnouncementBar');
    expect(search).toBeGreaterThan(0);
    expect(deliver).toBeGreaterThan(search);
    expect(ann).toBeGreaterThan(deliver);
    // search redesign (owner 11-12-2026): not over a product page or a search's results
    expect(home).toMatch(
      /const barOn =\s+\(tab === 'home' \|\| tab === 'shop'\) && !notifying && !orderTop && !productTop && !resultsTop;/,
    );
    expect(home).toMatch(/\{barOn && <AnnouncementBar onOpen=\{openAnnouncement\} \/>\}/);
    expect(home.match(/<AnnouncementBar\b/g)).toHaveLength(1);
  });
});
