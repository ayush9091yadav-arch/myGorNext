import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement, type ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { flatten, rnMock } from './rn-shim';

vi.mock('react-native', () => ({
  ...rnMock(),
  ScrollView: 'ScrollView',
  TextInput: 'TextInput',
  ActivityIndicator: 'ActivityIndicator',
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
const LEAVES = new Set<unknown>([sk.SkeletonPulse, sk.SkeletonBlock, sk.SkeletonFade]);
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
    expect(tree.filter((e) => e.type === sk.SkeletonBlock).length).toBeGreaterThan(12);
  });

  it('Home uses it, and the hero keeps a box of the banner size while it loads', () => {
    expect(src('account/HomeScreen.tsx')).toMatch(
      /q\.state === 'loading' \?[\s\S]{0,400}<SkeletonAccountCard \/>/,
    );
    const hero = src('home/HomeHero.tsx');
    // home hero redesign (11-12): a slide-sized box while the banners load; no overlap
    expect(hero).toMatch(/<SkeletonHero width=\{heroSlideWidth\(full\)\} height=\{BASE_H\} \/>/);
    expect(hero).not.toMatch(/BANNER_CARD_OVERLAP/);
  });
});

describe('point 30: "Ask the price" on the phone', () => {
  it('a Price on request tile, row, result and product page carry it; it dials the tel: line', () => {
    const ask = src('shop/AskPrice.tsx');
    expect(ask).toMatch(/Linking\.openURL\(callUrl\)/);
    expect(ask).toMatch(/useCallUrl\(\)/);
    // M3 (UX review 09-12-2026): no number set says to ask the salesperson (never a dead end)
    expect(ask).toMatch(
      /if \(!callUrl\) return <Text style=\{\[a\.plain, big && a\.plainBig\]\}>\{ASK_SALESPERSON_TEXT\}<\/Text>;/,
    );
    const ui = src('shop/ui.tsx');
    expect(ui.match(/onRequest\(p\) && /g)).toHaveLength(2);
    expect(src('shop/Results.tsx')).toMatch(/onRequest\(p\) && <AskPrice/);
    // product page redesign (owner 11-12-2026): the fixed bar's big "Ask the price"
    expect(src('ordering/ProductBars.tsx')).toMatch(/<AskPrice name=\{p\.name\} big \/>/);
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

describe('Switch Business Partner on the phone (Ruling 433 point 81, redone by Ruling 446)', async () => {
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
  const LONG =
    'Shree Ganesh Computer Peripherals and Networking Solutions Private Limited (Bardoli Branch)';
  const FIRMS = [
    { id: 'a', name: 'Mehta Infotech', role: 'owner' as const, code: 'C-DEV-0001' },
    { id: 'b', name: 'Zenith Systems', role: 'purchaser' as const, code: 'C-DEV-0002' },
    { id: 'c', name: LONG, role: 'accounts' as const },
  ];
  const view = (over: object = {}) => ({
    rows: firmRows(FIRMS, 'a'),
    count: 3,
    search: false,
    term: '',
    ask: null,
    busy: false,
    target: null,
    error: '',
    bottom: 34,
    ...over,
  });
  const body = (v: object, more: object = {}) =>
    render(fs.FirmSheetBody, {
      v,
      onTerm: vi.fn(),
      onPick: vi.fn(),
      onSwitch: vi.fn(),
      onStay: vi.fn(),
      onClose: vi.fn(),
      ...more,
    });
  const rowsOf = (tree: unknown) =>
    all(tree).filter((e) => e.type === 'Pressable' && e.props['accessibilityState']);

  it('the line: label and bold name, a button with ▾ for 2+, plain for one', () => {
    const onPress = vi.fn();
    const tree = render(fs.OrderingForRow, {
      label: 'Ordering for:',
      name: 'Mehta Infotech',
      onPress,
    });
    const btn = all(tree).find((e) => e.type === 'Pressable');
    expect(btn?.props['accessibilityLabel']).toBe('Ordering for: Mehta Infotech. Switch store');
    expect(btn?.props['hitSlop']).toEqual({ top: 4, bottom: 4 }); // 36 + 8 = 44 pt
    expect(textOf(tree)).toMatch(/Ordering for: \|Mehta Infotech/);
    press(btn);
    expect(onPress).toHaveBeenCalled();
    const one = render(fs.OrderingForRow, { label: 'Showing:', name: 'Mehta Infotech' });
    expect(all(one).some((e) => e.type === 'Pressable')).toBe(false);
    expect(all(one).some((e) => e.props['name'] === 'chevron')).toBe(false);
  });

  it('the sheet: title, count, current first with ✓ Current, the rest A to Z with code and role as plain text', () => {
    const onPick = vi.fn();
    const tree = body(view(), { onPick });
    const text = textOf(tree);
    expect(text).toMatch(/Switch store/);
    expect(text).toMatch(/You can work for 3 Business Partners\./);
    expect(text).not.toMatch(/firm/i);
    const rows = rowsOf(tree);
    expect(rows.map((r) => r.props['accessibilityLabel'])).toEqual([
      'Mehta Infotech, C-DEV-0001, Owner, current',
      `${LONG}, Accounts`,
      'Zenith Systems, C-DEV-0002, Purchaser',
    ]);
    expect(rows[0]?.props['disabled']).toBe(true);
    expect(rows[0]?.props['accessibilityState']).toMatchObject({ selected: true });
    expect(textOf(rows[0])).toMatch(/Current/);
    // Ruling 452 (was a tinted card with a green edge, Ruling 446): every row is a plain list row,
    // no border, no tint, no tile; the current one says ✓ Current, the others a chevron
    for (const r of rows) {
      const st = flatten(r.props['style'] as never);
      expect(st['borderWidth']).toBeUndefined();
      expect(st['backgroundColor']).toBe('#FFFFFF');
    }
    // no amber tile behind a building icon in any row
    for (const r of rows)
      expect(
        all(r).some((e) => flatten(e.props['style'] as never)['backgroundColor'] === '#FFF0C7'),
      ).toBe(false);
    expect(textOf(rows[2])).not.toMatch(/Current/);
    for (const r of rows) expect(flatten(r.props['style'] as never)['minHeight']).toBe(56);
    // the role as plain grey words (Ruling 452: no badge)
    expect(textOf(rows[0])).toMatch(/Owner/);
    expect(textOf(rows[2])).toMatch(/Purchaser/);
    expect(all(tree).some((e) => e.type === 'TextInput')).toBe(false);
    press(rows[2]);
    expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ id: 'b' }));
  });

  it('a long name wraps to two lines (never cut to one); the sheet leaves room for the home bar', () => {
    const tree = body(view());
    const name = all(tree).find((e) => e.type === 'Text' && e.props.children === LONG);
    expect(name?.props['numberOfLines']).toBe(2);
    const sheet = all(tree).find((e) => e.props['accessibilityViewIsModal']);
    expect(flatten(sheet?.props['style'] as never)['paddingBottom']).toBe(34 + 16);
    // a grab handle on top
    expect(all(tree).some((e) => e.props['testID'] === 'fs-grab')).toBe(true);
  });

  it('while switching: the tapped row says "Switching…", every row waits', () => {
    const tree = body(view({ busy: true, target: 'b' }));
    const rows = rowsOf(tree);
    for (const r of rows) expect(r.props['disabled']).toBe(true);
    expect(textOf(rows[2])).toMatch(/Switching…/);
    expect(rows[2]?.props['accessibilityState']).toMatchObject({ busy: true });
    expect(all(rows[2]).some((e) => e.type === 'ActivityIndicator')).toBe(true);
    expect(textOf(rows[1])).not.toMatch(/Switching/);
  });

  it('the question: Switch (yellow) and Stay; an error stays in the sheet as an alert', () => {
    const v = view({
      search: true,
      ask: 'Your cart has 2 items for Mehta Infotech. They stay saved for that Business Partner. Switch to Zenith Systems?',
      error: 'Could not switch the Business Partner. Try again.',
    });
    const onSwitch = vi.fn();
    const onStay = vi.fn();
    const tree = body(v, { onSwitch, onStay });
    expect(textOf(tree)).toMatch(/Your cart has 2 items for Mehta Infotech\. They stay saved/);
    const btns = all(tree).filter((e) => e.type === 'Pressable');
    const sw = btns.find((b) => textOf(b) === 'Switch');
    expect(flatten(sw?.props['style'] as never)['backgroundColor']).toBe('#F49A0F');
    press(sw);
    press(btns.find((b) => textOf(b) === 'Stay'));
    expect(onSwitch).toHaveBeenCalled();
    expect(onStay).toHaveBeenCalled();
    const alert = all(tree).find((e) => e.props['accessibilityRole'] === 'alert');
    expect(textOf(alert)).toMatch(/Could not switch the Business Partner\. Try again\./);
  });

  it('search: "Search your Business Partners" and "No Business Partner matches."', () => {
    const tree = body(view({ search: true, term: 'nothing like it' }));
    const input = all(tree).find((e) => e.type === 'TextInput');
    expect(input?.props['accessibilityLabel']).toBe('Search your Business Partners');
    expect(textOf(tree)).toMatch(/No Business Partner matches\./);
  });

  it("You's Business Partner card: name (two lines), code, role, Switch; opens the sheet", () => {
    const onPress = vi.fn();
    const me = {
      firm: { id: 'a', name: LONG, code: 'C-DEV-0001' },
      role: 'owner' as const,
      firms: FIRMS,
    };
    const tree = render(fs.PartnerCard, { me, onPress });
    const btn = all(tree).find((e) => e.type === 'Pressable');
    expect(btn?.props['accessibilityLabel']).toBe(
      `Business Partner: ${LONG}, C-DEV-0001, Owner. Switch store`,
    );
    expect(flatten(btn?.props['style'] as never)['minHeight']).toBeGreaterThanOrEqual(44);
    const name = all(tree).find((e) => e.type === 'Text' && e.props.children === LONG);
    expect(name?.props['numberOfLines']).toBe(2);
    expect(textOf(tree)).toMatch(/Business Partner\|/);
    expect(textOf(tree)).toMatch(/C-DEV-0001\|Owner\|Switch/);
    press(btn);
    expect(onPress).toHaveBeenCalled();
  });

  it('the toast, and the wiring: the sheet in a Modal, the badge count asks, the card under the hello', () => {
    expect(textOf(render(fs.FirmToastView, { text: 'Now ordering for Zenith Systems' }))).toBe(
      'Now ordering for Zenith Systems',
    );
    const home = src('Home.tsx');
    expect(home).toMatch(/items=\{ordering\?\.lines \?\? 0\}/);
    expect(home).toMatch(/showFirmToast\(switchedText\(firm\.name, mayOrder\(me\)\), firm\.id\)/);
    expect(src('home/FirmSwitch.tsx')).toMatch(
      /<SheetModal onRequestClose=\{onClose\}>/, // Ruling 553: the sheet's own slide, the dim fades
    );
    const you = src('account/AccountScreen.tsx');
    expect(you.indexOf('<PartnerCard')).toBeGreaterThan(you.indexOf('Hello, {me.firm.name}'));
    expect(you.indexOf('<PartnerCard')).toBeLessThan(you.indexOf('<YouGrid'));
  });
});
