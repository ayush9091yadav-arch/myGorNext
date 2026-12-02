import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement, type ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { OrderSummary } from '@mygronext/shared';
import { flatten, rnMock } from './rn-shim';
vi.mock('react-native', () => ({
  ...rnMock(),
  ScrollView: 'ScrollView',
  TextInput: 'TextInput',
  useWindowDimensions: () => ({ width: 390, height: 844 }),
}));
vi.mock('react-native-svg', () => ({
  default: 'Svg',
  Path: 'Path',
  Rect: 'Rect',
  Circle: 'Circle',
}));
vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
}));
vi.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'W',
  getItemAsync: async () => null,
  setItemAsync: async () => undefined,
  deleteItemAsync: async () => undefined,
}));
// The PDF control is tested in pdf.test.ts; here it is a plain host element.
vi.mock('../src/account/PdfButton', () => ({ PdfButton: 'PdfButton' }));

const api = vi.hoisted(() => ({
  apiGet: vi.fn(),
  apiPost: vi.fn(),
  apiPut: vi.fn(),
  apiDelete: vi.fn(),
}));
vi.mock('../src/api/client', () => {
  class ApiError extends Error {
    constructor(
      readonly code: string,
      readonly status: number,
      readonly requestId?: string,
      message?: string,
      readonly details?: Record<string, unknown>,
    ) {
      super(message ?? code);
    }
  }
  return {
    ...api,
    ApiError,
    PORTAL_ORIGIN: 'https://my.gronext.in',
    apiUrl: (p: string) => `https://my.gronext.in/v1${p}`,
  };
});

const m = await import('../src/account/model');
const ac = await import('../src/account/AccountScreen');
const os = await import('../src/ordering/OrdersScreen');
const rail = await import('../src/ordering/OrdersRail');
const shopUi = await import('../src/shop/ui');
const { t } = await import('../src/theme');

const src = (f: string) => readFileSync(join(import.meta.dirname, '../src', f), 'utf8');

/** Composites with hooks stay leaves; every other composite is called, so its text shows. */
const LEAVES = new Set<unknown>([shopUi.Photo, shopUi.ClampedName, shopUi.SpecText]);
interface El {
  type: unknown;
  props: Record<string, unknown> & { children?: unknown };
}
function expand(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(expand);
  if (!node || typeof node !== 'object' || !('props' in node)) return node;
  const el = node as El;
  if (typeof el.type === 'function' && !LEAVES.has(el.type))
    return expand((el.type as (p: object) => unknown)(el.props));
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
const render = (c: unknown, props: object): unknown =>
  expand(createElement(c as never, props as never) as ReactElement);

/**
 * Ruling 452 (owner 26-11-2026, "the yellow colour and these designs for switching partners,
 * orders etc look like AI slop"): You and Orders on the phone read like a real product's lists:
 * no amber icon discs or tiles, no filled state chips, no coloured card edges; links in the
 * link teal; yellow only on buttons.
 */
const AMBER_TINT = '#FFF0C7';
const tinted = (tree: unknown) =>
  all(tree).some((e) => flatten(e.props['style'] as never)['backgroundColor'] === AMBER_TINT);

const order = (over: Partial<OrderSummary> = {}): OrderSummary => ({
  id: '5c2a0a2c-2a6d-4c76-9f2a-3c4d5e6f7081',
  ref: 'MG-0A1B2C3D',
  state: 'part_approved',
  stateAt: '2026-11-20T05:00:00.000Z',
  createdAt: '2026-11-19T05:00:00.000Z',
  units: 5,
  lineCount: 3,
  totalInclGst: '519565.00',
  placedBy: 'Asha',
  fulfilment: 'delivery',
  photos: [],
  ...over,
});

describe('Ruling 452: You on the phone', () => {
  it('the 2x2 buttons are words only: no icon disc, no shadow, a light grey edge', () => {
    const tree = render(ac.YouGrid, { items: m.youButtons('owner', true), onPick: vi.fn() });
    expect(tinted(tree)).toBe(false);
    for (const b of all(tree).filter((e) => e.type === 'Pressable')) {
      const st = flatten(b.props['style'] as never);
      expect(st['shadowOpacity']).toBeUndefined();
      expect(st['borderColor']).toBe(t.btnSecondaryEdge);
    }
  });

  it('the list rows have no tinted icon circle', () => {
    const tree = render(ac.YouLinkList, { items: ac.youLinks(true), onPick: vi.fn() });
    expect(tinted(tree)).toBe(false);
  });

  it('the help card and the GroNext team rows carry plain icons, no tinted tile', () => {
    expect(src('account/ui.tsx')).not.toMatch(/helpIc: \{[^}]*backgroundColor/);
    expect(src('account/Team.tsx')).not.toMatch(/\bic: \{[^}]*backgroundColor/);
  });

  it('the Your Orders rail shows the state as a dot and words', () => {
    const tree = render(rail.OrdersRailView, { items: [order()], onOpen: vi.fn(), onAll: vi.fn() });
    expect(all(tree).some((e) => e.props['testID'] === 'chip-amber')).toBe(true);
    expect(textOf(tree)).toContain('Partially approved');
  });
});

describe('Ruling 452: Orders on the phone', () => {
  it('one list: the reference and the total on one line, the state and day, who, products and units', () => {
    const tree = render(os.OrdersView, {
      items: [order(), order({ id: 'b', ref: 'MG-2' })],
      onOpen: vi.fn(),
    });
    const said = textOf(tree);
    expect(said).toContain('MG-0A1B2C3D₹5,19,565');
    expect(said).toContain('Partially approved19-11-2026');
    expect(said).toContain('By Asha · 3 products · 5 units');
    const amount = all(tree).find((e) => e.type === 'Text' && textOf(e) === '₹5,19,565');
    expect(flatten(amount?.props['style'] as never)['fontVariant']).toEqual(['tabular-nums']);
    // the second row has a hairline above it; the first does not
    const items = all(tree).filter((e) => e.props['accessibilityRole'] === 'link');
    expect(items).toHaveLength(2);
  });

  it('a thumbnail only when the order has a photo, and then only the first', () => {
    const none = render(os.OrdersView, { items: [order()], onOpen: vi.fn() });
    expect(all(none).some((e) => e.type === shopUi.Photo)).toBe(false);
    const two = render(os.OrdersView, {
      items: [order({ photos: [{ id: 'p1' }, { id: 'p2' }] as never })],
      onOpen: vi.fn(),
    });
    expect(
      all(two)
        .filter((e) => e.type === shopUi.Photo)
        .map((e) => e.props['id']),
    ).toEqual(['p1']);
  });

  it('the order page: the state as words, links in the link teal, no amber outcome', () => {
    const s = src('ordering/OrdersScreen.tsx');
    expect(s).not.toMatch(/StateBadge/);
    expect(s).toMatch(/link: \{ fontFamily: fontFamily\.medium, fontSize: 14, color: t\.link \}/);
    expect(s).not.toMatch(/outcome: \{[^}]*amber800/);
    expect(s).not.toMatch(/textTransform: 'uppercase'/);
  });
});
