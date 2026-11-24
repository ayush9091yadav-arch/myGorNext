import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement, type ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { flatten, rnMock } from './rn-shim';

vi.mock('react-native', () => ({
  ...rnMock(),
  ScrollView: 'ScrollView',
  TextInput: 'TextInput',
  Modal: 'Modal',
  AccessibilityInfo: { announceForAccessibility: vi.fn() },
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
      /banners\.length > 0 \|\| loadingHero[\s\S]{0,120}marginTop: -BANNER_CARD_OVERLAP \* \(width \/ 390\)/,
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

describe('Switch firm on the phone (Ruling 433, point 81)', async () => {
  const fs = await import('../src/home/FirmSwitch');
  const { firmRows } = await import('@mygronext/shared');
  const textOf = (n: unknown): string =>
    all(n)
      .filter((e) => e.type === 'Text')
      .map((e) =>
        [e.props.children]
          .flat()
          .filter((c) => typeof c === 'string')
          .join(''),
      )
      .join('|');
  const press = (e: El | undefined) => (e?.props['onPress'] as () => void)();
  const FIRMS = [
    { id: 'a', name: 'Mehta Infotech', role: 'owner' as const, code: 'C-DEV-0001' },
    { id: 'b', name: 'Zenith Systems', role: 'owner' as const, code: 'C-DEV-0002' },
    { id: 'c', name: 'Alpha Peripherals', role: 'owner' as const },
  ];

  it('the line: label and bold name, a button with ▾ for 2+ firms, plain for one', () => {
    const onPress = vi.fn();
    const tree = render(fs.OrderingForRow, {
      label: 'Ordering for:',
      name: 'Mehta Infotech',
      onPress,
    });
    const btn = all(tree).find((e) => e.type === 'Pressable');
    expect(btn?.props['accessibilityLabel']).toBe('Ordering for: Mehta Infotech. Choose firm');
    expect(btn?.props['hitSlop']).toEqual({ top: 4, bottom: 4 }); // 36 + 8 = 44 pt
    expect(textOf(tree)).toMatch(/Ordering for: \|Mehta Infotech/);
    press(btn);
    expect(onPress).toHaveBeenCalled();
    const one = render(fs.OrderingForRow, { label: 'Showing:', name: 'Mehta Infotech' });
    expect(all(one).some((e) => e.type === 'Pressable')).toBe(false);
    expect(all(one).some((e) => e.props['name'] === 'chevron')).toBe(false);
  });

  it('the sheet: current first with Current, the rest A to Z, code under the name; no search under six', () => {
    const v = {
      rows: firmRows(FIRMS, 'a'),
      search: false,
      term: '',
      ask: null,
      busy: false,
      error: '',
    };
    const onPick = vi.fn();
    const tree = render(fs.FirmSheetBody, {
      v,
      onTerm: vi.fn(),
      onPick,
      onSwitch: vi.fn(),
      onStay: vi.fn(),
      onClose: vi.fn(),
    });
    const rows = all(tree).filter((e) => e.type === 'Pressable' && e.props['accessibilityState']);
    expect(rows.map((r) => r.props['accessibilityLabel'])).toEqual([
      'Mehta Infotech, C-DEV-0001, current',
      'Alpha Peripherals',
      'Zenith Systems, C-DEV-0002',
    ]);
    expect(rows[0]?.props['disabled']).toBe(true);
    for (const r of rows) expect(flatten(r.props['style'] as never)['minHeight']).toBe(56);
    expect(all(tree).some((e) => e.type === 'TextInput')).toBe(false);
    expect(textOf(tree)).not.toMatch(/Open now/);
    press(rows[2]);
    expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ id: 'b' }));
  });

  it('the question: Switch (yellow) and Stay; an error stays in the sheet', () => {
    const v = {
      rows: firmRows(FIRMS, 'a'),
      search: true,
      term: '',
      ask: 'Your cart has 2 items for Mehta Infotech. They stay saved for that firm. Switch to Zenith Systems?',
      busy: false,
      error: 'The firm was not switched. Try again.',
    };
    const onSwitch = vi.fn();
    const onStay = vi.fn();
    const tree = render(fs.FirmSheetBody, {
      v,
      onTerm: vi.fn(),
      onPick: vi.fn(),
      onSwitch,
      onStay,
      onClose: vi.fn(),
    });
    expect(textOf(tree)).toMatch(/Your cart has 2 items for Mehta Infotech\. They stay saved/);
    const btns = all(tree).filter((e) => e.type === 'Pressable');
    const sw = btns.find((b) => textOf(b) === 'Switch');
    expect(flatten(sw?.props['style'] as never)['backgroundColor']).toBe('#FFD814');
    press(sw);
    press(btns.find((b) => textOf(b) === 'Stay'));
    expect(onSwitch).toHaveBeenCalled();
    expect(onStay).toHaveBeenCalled();
    expect(all(tree).find((e) => e.props['accessibilityRole'] === 'alert')).toBeDefined();
  });

  it('the toast, and the wiring: the sheet in a Modal, the badge count asks, the You row above Log out', () => {
    expect(textOf(render(fs.FirmToastView, { text: 'Now ordering for Zenith Systems' }))).toBe(
      'Now ordering for Zenith Systems',
    );
    const home = src('Home.tsx');
    expect(home).toMatch(/items=\{ordering\?\.lines \?\? 0\}/);
    expect(home).toMatch(/showFirmToast\(switchedText\(firm\.name, mayOrder\(me\)\), firm\.id\)/);
    expect(src('home/FirmSwitch.tsx')).toMatch(
      /<Modal visible transparent animationType="slide" onRequestClose=\{onClose\}>/,
    );
    expect(src('account/AccountScreen.tsx')).toMatch(
      /\[switchFirmLink\(me\.firm\.name\), LOGOUT_LINK\]/,
    );
  });
});
