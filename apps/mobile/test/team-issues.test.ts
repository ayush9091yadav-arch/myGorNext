import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement, type ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { DEV_DESK_LINES, resolveTeam, type Issue } from '@mygronext/shared';
import { rnMock } from './rn-shim';

// Your GroNext team and Report a problem on the phone (plan 9, rulings 139-150). Synthetic data.

vi.mock('react-native', () => ({
  ...rnMock(),
  ScrollView: 'ScrollView',
  TextInput: 'TextInput',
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
vi.mock('expo-constants', () => ({
  default: { expoConfig: { extra: { apiBaseUrl: 'https://my.gronext.in' } } },
}));
vi.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'W',
  getItemAsync: async () => null,
  setItemAsync: async () => undefined,
  deleteItemAsync: async () => undefined,
}));

const { Linking } = await import('react-native');
const team = await import('../src/account/Team');
const rep = await import('../src/account/ReportScreen');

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
const render = (c: unknown, props: object): unknown =>
  expand(createElement(c as never, props as never) as ReactElement);
const links = (tree: unknown) => all(tree).filter((e) => e.props['accessibilityRole'] === 'link');
const press = (e: El | undefined) => (e?.props['onPress'] as () => void)();

const NAMED = resolveTeam(
  {
    territory: 'Sample West',
    buys: ['IT', 'CE'],
    salesPerson: 'Asha Sample',
    owners: { IT: 'Ravi Sample', CE: null, SDA: null },
  },
  DEV_DESK_LINES,
);
const DESK_TELS = [`tel:${DEV_DESK_LINES.it}`, `tel:${DEV_DESK_LINES.ce_sda}`];

describe('team sheet (Home)', () => {
  it('names per category, the territory, desk lines only, tap to call', () => {
    const onReport = vi.fn();
    const tree = render(team.TeamSheetView, { team: NAMED, onReport });
    const text = textOf(tree);
    expect(text).toContain('Your GroNext team');
    expect(text).toContain('Territory: Sample West');
    expect(text).toContain('Ravi SampleIT line +91 00000 00101');
    expect(text).toContain('Asha SampleCE & SDA line +91 00000 00102');
    expect(text).toContain('GroNext CE & SDA deskCE & SDA line +91 00000 00102');
    expect(text).not.toMatch(/whatsapp|dealer|coming soon|not assigned/i);

    const open = vi.mocked(Linking.openURL);
    open.mockClear();
    for (const l of links(tree).filter((e) =>
      String(e.props['accessibilityLabel']).startsWith('Call'),
    ))
      press(l);
    expect(open.mock.calls.map((c) => c[0])).toEqual([
      `tel:${DEV_DESK_LINES.it}`,
      `tel:${DEV_DESK_LINES.ce_sda}`,
      `tel:${DEV_DESK_LINES.ce_sda}`,
    ]);
    for (const [url] of open.mock.calls) expect(DESK_TELS).toContain(url);

    press(links(tree).find((e) => textOf(e) === 'Report a problem'));
    expect(onReport).toHaveBeenCalledOnce();
  });

  it('Ruling 511: the You page hides the link (its list has Report a problem)', () => {
    const text = textOf(render(team.TeamSheetView, { onReport: vi.fn(), showReport: false }));
    expect(text).toContain('Your GroNext team');
    expect(text).not.toContain('Report a problem');
  });

  it('desks only: two cards, no territory', () => {
    const text = textOf(
      render(team.TeamSheetView, { team: resolveTeam(null, DEV_DESK_LINES), onReport: vi.fn() }),
    );
    expect(text).toContain('GroNext IT desk');
    expect(text).toContain('GroNext CE & SDA desk');
    expect(text).not.toContain('Territory');
  });

  it('before the team read answers: the general help card, and still Report a problem', () => {
    const text = textOf(render(team.TeamSheetView, { onReport: vi.fn() }));
    expect(text).toContain('Need help? Call your GroNext team');
    expect(text).toContain('Report a problem');
  });
});

describe('category card (product and offer screens)', () => {
  it("that category's card with its desk line; no card means the help card", () => {
    const tree = render(team.CategoryTeamView, {
      card: NAMED.byCategory.IT,
      lead: 'Need details?',
    });
    expect(textOf(tree)).toContain('Need details? Call Ravi Sample');
    expect(textOf(tree)).toContain('IT line +91 00000 00101');
    const open = vi.mocked(Linking.openURL);
    open.mockClear();
    press(links(tree)[0]);
    expect(open).toHaveBeenCalledWith(`tel:${DEV_DESK_LINES.it}`);
    expect(textOf(render(team.CategoryTeamView, { lead: 'Need details?' }))).toBe(
      'Need details? Call your GroNext team',
    );
  });

  it('the product and offer screens use it by category', () => {
    const src = (f: string) => readFileSync(join(import.meta.dirname, '../src/shop', f), 'utf8');
    expect(src('ProductScreen.tsx')).toMatch(/<CategoryTeam category=\{p\.category\}/);
    expect(src('OffersScreens.tsx')).toMatch(/<CategoryTeam category=\{o\.category\}/);
  });
});

describe('Report a problem', () => {
  const issue = (over: Partial<Issue> = {}): Issue => ({
    id: '3d000000-0000-4000-8000-000000000001',
    ref: 'PP-3D000000',
    type: 'ledger_mismatch',
    text: 'The ledger shows IN 2001 twice.',
    status: 'open',
    createdAt: '2026-11-19T05:00:00.000Z',
    updatedAt: '2026-11-19T05:00:00.000Z',
    ...over,
  });

  it('lists the reports with status, reply line and the text as text', () => {
    const tree = render(rep.ReportList, {
      items: [
        issue(),
        issue({
          id: '3d000000-0000-4000-8000-000000000002',
          type: 'privacy',
          text: '<b>copy</b> of my data please',
        }),
        issue({
          id: '3d000000-0000-4000-8000-000000000003',
          status: 'resolved',
          updatedAt: '2026-11-20T05:00:00.000Z',
        }),
      ],
    });
    const text = textOf(tree);
    expect(text).toContain('Ledger mismatchOpenPP-3D000000, sent 19-11-2026');
    expect(text).toContain('We reply within 1 working day');
    expect(text).toContain('Acknowledged within 1 working day');
    expect(text).toContain('<b>copy</b> of my data please');
    expect(text).toContain('Resolved');
    expect(text).toContain('updated 20-11-2026');
    expect(text.match(/within 1 working day/g)).toHaveLength(2);
    expect(text).not.toMatch(/hours? left|overdue by/i);
    expect(textOf(render(rep.ReportList, { items: [] }))).toBe(
      'You have not reported a problem in the last 6 months.',
    );
  });

  it('six types to pick from', () => {
    const onPick = vi.fn();
    const tree = render(rep.TypePicker, { value: 'login', onPick });
    const chips = all(tree).filter((e) => e.props['accessibilityRole'] === 'button');
    expect(chips.map(textOf)).toEqual([
      'Ledger mismatch',
      'Document missing',
      'Delivery',
      'Login',
      'Privacy request',
      'Other',
    ]);
    expect(chips[3]?.props['accessibilityState']).toEqual({ selected: true });
    press(chips[4]);
    expect(onPick).toHaveBeenCalledWith('privacy');
  });

  it('opens from Account and from Home, under the Account tab; Back closes it', () => {
    const src = (f: string) => readFileSync(join(import.meta.dirname, '../src', f), 'utf8');
    const home = src('Home.tsx');
    // Ruling 388: Report a problem is a screen on the You tab's stack (when no page is open).
    expect(home).toMatch(
      /: reporting\s*\?\s*\[\s*\{\s*key: 'report',\s*node: <ReportScreen onBack=\{\(\) => setReporting\(false\)\} \/>/,
    );
    expect(home).toMatch(/report=\{openReport\}/);
    expect(home).toMatch(/onReport=\{openReport\}/);
    expect(home).toMatch(/if \(reporting\) \{\s+setReporting\(false\);\s+return true;/);
    expect(src('account/AccountScreen.tsx')).toMatch(/Report a problem/);
    expect(src('account/HomeScreen.tsx')).toMatch(/<TeamSheet onReport=\{report\} \/>/);
  });
});
