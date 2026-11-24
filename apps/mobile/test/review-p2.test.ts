import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement, type ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { rnMock } from './rn-shim';

vi.mock('react-native', () => ({
  ...rnMock(),
  ScrollView: 'ScrollView',
  TextInput: 'TextInput',
  Linking: { openURL: vi.fn(async () => undefined) },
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

// Review P2 (Ruling 433) on the phone. Synthetic data only.

const sk = await import('../src/ui/Skeleton');

const src = (f: string) => readFileSync(join(import.meta.dirname, '../src', f), 'utf8');

interface El {
  type: unknown;
  props: Record<string, unknown> & { children?: unknown };
}
const LEAVES = new Set<unknown>([sk.SkeletonPulse, sk.SkeletonBlock]);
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
const render = (c: unknown, props: object): unknown =>
  expand(createElement(c as never, props as never) as ReactElement);

describe('point 13: the Home skeleton keeps the hero and the account card', () => {
  it('the account card loads as blocks under one "Loading your account figures"', () => {
    const tree = all(render(sk.SkeletonAccountCard, {}));
    const pulse = tree.find((e) => e.type === sk.SkeletonPulse);
    expect(pulse?.props['label']).toBe('Loading your account figures');
    expect(tree.filter((e) => e.type === sk.SkeletonBlock).length).toBe(10);
  });

  it('Home uses it, and the hero keeps a box of the banner size while it loads', () => {
    expect(src('account/HomeScreen.tsx')).toMatch(
      /q\.state === 'loading' \?[\s\S]{0,400}<SkeletonAccountCard \/>/,
    );
    const hero = src('home/HomeHero.tsx');
    expect(hero).toMatch(/height=\{Math\.round\(width \/ BANNER_ASPECT\)\}/);
    expect(hero).toMatch(
      /banners\.length > 0 \|\| loadingHero \? \{ marginTop: -BANNER_CARD_OVERLAP \}/,
    );
  });
});

describe('point 30: "Ask the price" on the phone', () => {
  it('a Price on request tile, row, result and product page carry it; it dials the tel: line', () => {
    const ask = src('shop/AskPrice.tsx');
    expect(ask).toMatch(/Linking\.openURL\(`tel:\$\{line\.phone\}`\)/);
    expect(ask).toMatch(/askPriceLine\(/);
    expect(ask).toMatch(/if \(!line\) return null;/);
    const ui = src('shop/ui.tsx');
    expect(ui.match(/onRequest\(p\) && /g)).toHaveLength(2);
    expect(src('shop/Results.tsx')).toMatch(/onRequest\(p\) && <AskPrice/);
    expect(src('shop/ProductScreen.tsx')).toMatch(
      /<AskPrice name=\{p\.name\} category=\{p\.category\} \/>/,
    );
  });
});

describe('points 60, 61 and 68 on the phone', () => {
  it('"Your payments" only with a cheque; devices by deviceName', () => {
    const you = src('account/AccountScreen.tsx');
    expect(you).toMatch(/\{cheques\.length > 0 && \(\s*<Sheet label="Your payments">/);
    expect(you).not.toMatch(/No cheques waiting to clear/);
    expect(you).toMatch(/<Text style=\{a\.name\}>\{deviceName\(d\)\}<\/Text>/);
  });

  it('login: Get code is grey until ten digits', () => {
    const phone = src('login/PhoneStep.tsx');
    expect(phone).toMatch(/disabled=\{digits\.length !== 10\}/);
    expect(phone).toMatch(/if \(digits\.length === 10\) void submit\(\);/);
  });
});

describe('point 55: "How to pay" on the phone', () => {
  it('values as selectable text, no Copy button (no clipboard module), nothing for null', async () => {
    const { HowToPay } = await import('../src/account/HowToPay');
    const tree = all(render(HowToPay, { payTo: { upiId: 'gronext.test@testbank' } }));
    const value = tree.find((e) => e.props.children === 'gronext.test@testbank');
    expect(value?.props['selectable']).toBe(true);
    expect(tree.some((e) => e.props['accessibilityRole'] === 'button')).toBe(false);
    expect(render(HowToPay, { payTo: null })).toBeNull();
  });
});

describe('point 50 on the phone: Outstanding and Documents share the row', () => {
  it('no status edge; a document row reads date left, one status chip right', () => {
    const out = src('account/OutstandingScreen.tsx');
    expect(out).not.toMatch(/borderLeftWidth: 4/);
    expect(out).not.toMatch(/statusEdge/);
    const docs = src('account/DocumentsScreen.tsx');
    expect(docs).toMatch(
      /<Text style=\{\[o_\.meta, o_\.fill\]\} numberOfLines=\{1\}>\s*\{formatDmy\(x\.date\)\}\s*<\/Text>\s*<View style=\{o_\.right\}>\s*<StatusBadge/,
    );
  });
});
