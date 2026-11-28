import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement, type ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { DEV_DESK_LINES, resolveTeam } from '@mygronext/shared';
import { rnMock } from './rn-shim';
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

const dd = await import('../src/account/DocumentDetail');
const shopUi = await import('../src/shop/ui');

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
const buttons = (tree: unknown) =>
  all(tree).filter((e) => ['button', 'link'].includes(String(e.props['accessibilityRole'])));

// Owner 27-11-2026 ("look at amazon"): the app's document detail as Amazon's phone order
// details. Synthetic values only.
describe('document detail like Amazon (app, owner 27-11)', () => {
  const totals = {
    taxable: '10000.00',
    discount: '0.00',
    otherCharges: '0.00',
    cgst: '900.00',
    sgst: '900.00',
    igst: '0.00',
    roundOff: '0.00',
    total: '11800.00',
  };

  it('Delivered to and the summary are rows with a glance; a tap opens them', () => {
    const onToggle = vi.fn();
    const closed = render(dd.ShipToBox, {
      shipTo: { lines: ['Plot 9, GIDC'], source: 'document' },
      firmName: 'Synth Traders',
      code: 'IN',
      open: false,
      onToggle,
    });
    expect(textOf(closed)).toBe('Delivered toSynth Traders');
    const row = buttons(closed)[0];
    expect(row?.props['accessibilityState']).toEqual({ expanded: false });
    (row?.props['onPress'] as () => void)();
    expect(onToggle).toHaveBeenCalled();
    const opened = render(dd.ShipToBox, {
      shipTo: { lines: ['Plot 9, GIDC'], source: 'document' },
      firmName: 'Synth Traders',
      code: 'IN',
      open: true,
      onToggle,
    });
    expect(textOf(opened)).toBe('Delivered toSynth TradersPlot 9, GIDC');
    const sum = render(dd.SummaryBox, { title: 'Invoice', totals, open: false, onToggle });
    expect(textOf(sum)).toBe('Invoice summaryGrand total ₹11,800.00');
    expect(textOf(render(dd.SummaryBox, { title: 'Invoice', totals, open: true, onToggle }))).toBe(
      'Invoice summaryTaxable value₹10,000.00CGST₹900.00SGST₹900.00Grand total₹11,800.00',
    );
  });

  it('Payment stays open: what is due, the status as red words, See Outstanding', () => {
    const onOutstanding = vi.fn();
    const pay = render(dd.PaymentBox, {
      pay: {
        title: 'Payment',
        rows: [
          { label: 'Invoice amount', value: '₹11,800.00' },
          { label: 'Due on', value: '21-11-2026' },
          { label: 'Still due', value: '₹5,000.00', strong: true },
        ],
        badge: { tone: 'overdue', text: 'Overdue 6 days' },
      },
      hideAmount: true,
      onOutstanding,
    });
    expect(textOf(pay)).toBe(
      'PaymentDue on21-11-2026Still due₹5,000.00Overdue by 6 daysSee Outstanding',
    );
    const status = all(pay).find((e) => textOf(e) === 'Overdue by 6 days' && e.type === 'Text');
    expect(JSON.stringify(status?.props['style'])).toContain('#');
    const link = buttons(pay).find((e) => textOf(e) === 'See Outstanding');
    (link?.props['onPress'] as () => void)();
    expect(onOutstanding).toHaveBeenCalled();
    expect(buttons(pay).filter((e) => e.props['accessibilityState'])).toHaveLength(0);
  });

  it('the items box: the stage reached as the heading; full-width actions in Amazon order', () => {
    const head = render(dd.ShipmentHeader, {
      head: { title: 'Delivered 21 November', note: 'Handed over by Mark Express', tone: 'done' },
    });
    expect(textOf(head)).toBe('Delivered 21 NovemberHanded over by Mark Express');
    const team = resolveTeam(null, DEV_DESK_LINES);
    const onTrack = vi.fn();
    const acts = render(dd.DocActions, {
      title: 'Invoice',
      tracking: false,
      onTrack,
      pdf: 'PDF',
      onReport: vi.fn(),
      cards: [team.byCategory.IT],
    });
    expect(buttons(acts).map((b) => textOf(b))).toEqual([
      'Track delivery',
      'Report a problem with this invoice',
      'Call GroNext IT deskIT · +91 00000 00101',
    ]);
    (buttons(acts)[0]?.props['onPress'] as () => void)();
    expect(onTrack).toHaveBeenCalled();
    const on = render(dd.DocActions, {
      title: 'Invoice',
      tracking: true,
      onTrack,
      track: 'TRACKER',
      cards: [],
    });
    expect(textOf(on)).toBe('Hide trackingTRACKER');
    expect(buttons(on)[0]?.props['accessibilityState']).toEqual({ expanded: true });
  });

  it('the screen: no bottom bar, the tracker always shown (owner 28-11), rails, the desk of the items', () => {
    const s = src('account/DocumentDetail.tsx');
    expect(s).not.toMatch(/bottomBar/);
    expect(s).toMatch(
      /!doc\.cancelled && delivery && <DeliveryTrack date=\{doc\.date\} delivery=\{delivery\} \/>/,
    );
    expect(s).toMatch(/documentHeading\(doc\.code\)/);
    expect(s).toMatch(/<RailSheet title="Buy it again"/);
    expect(s).toMatch(/Related to items in this \$\{title\.toLowerCase\(\)\}/);
    expect(s).toMatch(/<RailSheet title="New launches"/);
    expect(s).toMatch(/const cards = helpCards\(/);
    expect(s).not.toMatch(/Go to cart/);
    expect(src('Home.tsx')).toMatch(/openOutstanding=\{\(\) => go\('outstanding'\)\}/);
  });
});
