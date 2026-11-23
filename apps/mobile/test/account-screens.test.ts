import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { createElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import {
  OPENING_CHEQUES_LABEL,
  OPENING_OPEN_LABEL,
  type LedgerStatement,
  type OpenItem,
  type Outstanding,
} from '@mygronext/shared';
import { flatten, rnMock, walk } from './rn-shim';

vi.mock('react-native', () => rnMock());
vi.mock('react-native-svg', () => ({
  default: 'Svg',
  Path: 'Path',
  Rect: 'Rect',
  Circle: 'Circle',
}));
vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
}));

const m = await import('../src/account/model');
const { TabBar } = await import('../src/account/TabBar');

const TODAY = '2026-11-20';

describe('tab bar', () => {
  it('Home, Shop, Cart, You (Ruling 348): Cart only when the person may order', () => {
    expect(m.tabsFor('owner', true)).toEqual(['home', 'shop', 'cart', 'account']);
    expect(m.tabsFor('purchaser', true)).toEqual(['home', 'shop', 'cart', 'account']);
    expect(m.tabsFor('owner')).toEqual(['home', 'shop', 'account']);
    expect(m.tabsFor('accounts')).toEqual(['home', 'shop', 'account']);
    expect(m.tabsFor('viewer')).toEqual(['home', 'shop', 'account']);
    expect(m.TAB_LABEL.account).toBe('You');
    // the old tabs are now pages over You; the ledger only with ledger.view (Ruling 130)
    expect(m.youPagesFor('owner')).toEqual(['outstanding', 'ledger', 'documents', 'wishlist']);
    expect(m.youPagesFor('accounts')).toEqual(['outstanding', 'ledger', 'documents', 'wishlist']);
    expect(m.youPagesFor('purchaser')).toEqual(['outstanding', 'documents', 'wishlist']);
    // Ruling 400: every role keeps a Wish List.
    expect(m.youPagesFor('viewer')).toEqual(['outstanding', 'documents', 'wishlist']);
  });

  it('the You page buttons: Your Orders as ordering allows, the ledger with ledger.view', () => {
    expect(m.youButtons('owner', true)).toEqual([
      'orders',
      'outstanding',
      'ledger',
      'documents',
      'wishlist',
    ]);
    expect(m.youButtons('purchaser', true)).toEqual([
      'orders',
      'outstanding',
      'documents',
      'wishlist',
    ]);
    expect(m.youButtons('accounts', false)).toEqual([
      'outstanding',
      'ledger',
      'documents',
      'wishlist',
    ]);
    expect(m.youButtons('viewer', false)).toEqual(['outstanding', 'documents', 'wishlist']);
    expect(m.youPageOf('wishlist')).toBe('wishlist');
    expect(m.youPageOf('ledger')).toBe('ledger');
    expect(m.youPageOf('account')).toBeNull();
  });

  it('the Cart tab carries a small amber count of its lines', () => {
    const tree = (TabBar as (p: object) => ReturnType<typeof createElement>)({
      tabs: m.tabsFor('owner', true),
      current: 'home',
      onPick: vi.fn(),
      cartLines: 3,
    });
    const els = walk(tree);
    const badges = els.filter((e) => e.props['testID'] === 'tab-badge');
    expect(badges).toHaveLength(1);
    expect(flatten(badges[0]?.props['style'] as never)['backgroundColor']).toBe('#F8A90D');
    const cart = els.find((e) => e.props['accessibilityLabel'] === 'Cart, 3 items');
    expect(cart).toBeDefined();
    const none = (TabBar as (p: object) => ReturnType<typeof createElement>)({
      tabs: m.tabsFor('owner', true),
      current: 'cart',
      onPick: vi.fn(),
      cartLines: 0,
    });
    expect(walk(none).filter((e) => e.props['testID'] === 'tab-badge')).toHaveLength(0);
  });

  it('marks the open tab with a 4 x 43 amber bar on its top edge; every label black (Ruling 211)', () => {
    const tree = (TabBar as (p: object) => ReturnType<typeof createElement>)({
      tabs: m.tabsFor('owner', true),
      current: 'account',
      onPick: vi.fn(),
    });
    const els = walk(tree);
    const tabs = els.filter((e) => e.props['accessibilityRole'] === 'tab');
    expect(tabs.map((x) => x.props['accessibilityLabel'])).toEqual(['Home', 'Shop', 'Cart', 'You']);
    const open = tabs.find(
      (x) => (x.props['accessibilityState'] as { selected: boolean }).selected,
    );
    expect(open?.props['accessibilityLabel']).toBe('You');
    const markers = els.filter((e) => e.props['testID'] === 'tab-marker');
    expect(markers).toHaveLength(1);
    const st = flatten(markers[0]?.props['style'] as never);
    expect(st).toMatchObject({
      top: -1,
      width: 43,
      height: 4,
      borderRadius: 2,
      backgroundColor: '#F8A90D',
    });
    // icons and labels black (#171717) on every tab; the open label semibold
    const labels = els
      .filter((e) => e.type === 'Text')
      .map((e) => flatten(e.props['style'] as never));
    expect(labels.every((x) => x['color'] === '#171717')).toBe(true);
    expect(labels.filter((x) => x['fontFamily'] === 'Inter_600SemiBold')).toHaveLength(1);
    // bottom inset added below the 56pt tabs
    expect(
      flatten((tree.props as Record<string, unknown>)['style'] as never)['paddingBottom'],
    ).toBe(34);
  });
});

const line = (date: string, n: number, over: Record<string, unknown> = {}) => ({
  date,
  code: 'IN' as const,
  number: String(5000 + n),
  narration: 'Sales',
  debit: '100.00',
  credit: '0.00',
  balance: '100.00',
  cancelled: false,
  ...over,
});

const statement = (lines: ReturnType<typeof line>[]): LedgerStatement => ({
  from: '2026-04-01',
  to: '2026-11-19',
  windowStart: '2026-04-01',
  opening: '1000.00',
  debit: '3000.00',
  credit: '0.00',
  closing: '4000.00',
  lines,
});

describe('ledger rows (Ruling R16)', () => {
  it('opening first, month headings, total and closing last', () => {
    const rows = m.ledgerRows(
      statement([line('2026-04-10', 1), line('2026-05-02', 2), line('2026-05-03', 3)]),
      m.PHONE_LINES,
    );
    expect(rows.map((r) => r.kind)).toEqual([
      'opening',
      'month',
      'line',
      'month',
      'line',
      'line',
      'total',
      'closing',
    ]);
    expect(rows[3]).toMatchObject({ label: 'May 2026', n: 2, debit: '200.00' });
  });

  it('a phone shows the latest 25 lines with "Load more" for the earlier ones', () => {
    const many = Array.from({ length: 30 }, (_, i) => line('2026-06-01', i));
    const rows = m.ledgerRows(statement(many), m.PHONE_LINES);
    const shown = rows.flatMap((r) => (r.kind === 'line' ? [r.line.number] : []));
    expect(shown).toHaveLength(25);
    expect(shown[0]).toBe('5005');
    expect(rows[1]).toEqual({ kind: 'more', hidden: 5 });
    // the month heading still counts the whole month
    expect(rows[2]).toMatchObject({ kind: 'month', n: 30 });
    const all = m.ledgerRows(statement(many), null);
    expect(all.filter((r) => r.kind === 'line')).toHaveLength(30);
    expect(all.some((r) => r.kind === 'more')).toBe(false);
  });

  it('presets end yesterday for the ledger, today for documents, held inside the window (Ruling 212)', () => {
    expect(m.periodChoices(TODAY, 'yesterday').map((p) => [p.label, p.range])).toEqual([
      ['This month', { from: '2026-11-01', to: '2026-11-19' }],
      ['Last month', { from: '2026-10-01', to: '2026-10-31' }],
      ['This quarter', { from: '2026-10-01', to: '2026-11-19' }],
      ['This financial year', { from: '2026-04-01', to: '2026-11-19' }],
    ]);
    expect(m.periodChoices(TODAY, 'today')[0]?.range).toEqual({
      from: '2026-11-01',
      to: TODAY,
    });
    expect(m.thisFinancialYear(TODAY, 'yesterday')).toEqual({
      from: '2026-04-01',
      to: '2026-11-19',
    });
  });
});

describe('documents chips (decision 90)', () => {
  const sum = {
    from: '2026-04-01',
    to: TODAY,
    byType: {
      IN: { count: 4, total: '200.00' },
      CN: { count: 1, total: '-5.00' },
      GR: { count: 0, total: '0.00' },
    },
    byStatus: { paid: 1, part_paid: 0, due: 2, overdue: 1, credit: 1, cancelled: 0 },
  };

  it('status chips show for all and invoices, never for CN or GR', () => {
    expect(m.statusChipsShown(null)).toBe(true);
    expect(m.statusChipsShown('IN')).toBe(true);
    expect(m.statusChipsShown('CN')).toBe(false);
    expect(m.statusChipsShown('GR')).toBe(false);
    expect(m.STATUS_CHIPS.map((c) => c.label)).toEqual([
      'Any status',
      'Paid',
      'Part paid',
      'Due',
      'Overdue',
    ]);
  });

  it('counts come from the summary and the path carries the filters', () => {
    expect(m.typeCount(sum, null)).toBe(5);
    expect(m.typeCount(sum, 'IN')).toBe(4);
    expect(m.typeCount(undefined, 'IN')).toBeNull();
    expect(m.statusCount(sum, 'overdue')).toBe(1);
    expect(m.statusCount(sum, null)).toBeNull();
    const range = { from: '2026-04-01', to: TODAY };
    expect(m.documentsPath('IN', range, 'overdue')).toBe(
      '/documents?type=IN&from=2026-04-01&to=2026-11-20&status=overdue',
    );
    // a status is dropped for credit notes
    expect(m.documentsPath('CN', range, 'overdue')).toBe(
      '/documents?type=CN&from=2026-04-01&to=2026-11-20',
    );
  });
});

describe('outstanding number cards (moved from Home, Ruling 127)', () => {
  const doc = (over: Record<string, unknown>) => ({
    id: '5f1e2d3c-4b5a-4968-8776-655443322110',
    kind: 'document' as const,
    code: 'IN' as const,
    number: '1',
    postedOn: '2026-10-03',
    dueOn: '2026-11-02',
    overdueDays: 18,
    amount: '50000.00',
    open: '50000.00',
    cheque: null,
    ...over,
  });
  const o: Outstanding = {
    overdue: '50000.00',
    dueIn7: '8000.00',
    dueLater: '0.00',
    chequesInHand: '-15000.00',
    total: '43000.00',
    ledgerBalance: '58000.00',
    tiesToLedger: true,
    items: [
      doc({}),
      doc({ number: '2', dueOn: '2026-11-25', overdueDays: null, open: '8000.00' }),
      doc({
        kind: 'cheque',
        code: 'RCT',
        number: '88',
        dueOn: null,
        open: '-15000.00',
        cheque: { number: '004512', bank: null, date: null },
      }),
    ],
  };

  it('overdue, due in 7 days, last payment and cheques in hand', () => {
    const lines = [line('2026-11-18', 1, { code: 'RCT', debit: '0.00', credit: '30000.00' })];
    const cards = m.glanceCards(o, lines, true, TODAY);
    expect(cards.map((c) => c.title)).toEqual([
      'Overdue',
      'Due in 7 days',
      'Last payment',
      'Cheques in hand',
    ]);
    expect(cards[0]).toMatchObject({ bad: true, note: 'oldest 18 days' });
    expect(cards[1]?.note).toBe('1 bill, next 25-11');
    expect(cards[2]).toMatchObject({ value: { money: '30000.00' }, note: 'RCT 18-11' });
    expect(cards[3]).toMatchObject({ value: { count: 1 }, note: '₹15,000' });
  });

  it('no last payment card without the ledger', () => {
    expect(m.glanceCards(o, undefined, false, TODAY).map((c) => c.title)).not.toContain(
      'Last payment',
    );
  });
});

describe('rolled lines and the ledger tie (Rulings 98, 99)', () => {
  const item = (over: Partial<OpenItem>): OpenItem => ({
    id: '5f1e2d3c-4b5a-4968-8776-655443322119',
    kind: 'document',
    code: null,
    number: OPENING_OPEN_LABEL,
    postedOn: '2026-04-01',
    dueOn: null,
    overdueDays: null,
    amount: '750.00',
    open: '750.00',
    cheque: null,
    ...over,
  });
  const fmt = (v: string) => v;

  it('the rolled opening line reads Overdue; the rolled cheque line keeps its own name', () => {
    expect(m.openItemWhen(item({}))).toBe('Overdue');
    expect(m.isRolled(item({}))).toBe(true);
    const rolledCheque = item({
      kind: 'cheque',
      number: OPENING_CHEQUES_LABEL,
      cheque: { number: OPENING_CHEQUES_LABEL, bank: null, date: null },
    });
    expect(m.openItemLabel(rolledCheque)).toBe('Cheques in hand (before 1-Apr-2026)');
    expect(m.openItemWhen(rolledCheque)).toBe('01-04-2026');
    const cheque = item({
      kind: 'cheque',
      number: '88',
      cheque: { number: '004512', bank: 'Test Bank', date: '2026-11-22' },
    });
    expect(m.openItemLabel(cheque)).toBe('Cheque 004512');
    expect(m.openItemWhen(cheque)).toBe('22-11-2026');
    expect(m.isRolled(cheque)).toBe(false);
  });

  it('the R15 line only when the figures tie, with the API ledger figure', () => {
    const o: Outstanding = {
      overdue: '0.00',
      dueIn7: '0.00',
      dueLater: '0.00',
      chequesInHand: '3400.00',
      total: '7532.85',
      ledgerBalance: '4132.85',
      tiesToLedger: true,
      items: [],
    };
    expect(m.ledgerTieLine(o, fmt)).toBe(
      'Less cheques in hand, already credited in ledger: 3400.00 = Ledger balance ₹4,132.85 Dr',
    );
    expect(m.ledgerTieLine({ ...o, tiesToLedger: false }, fmt)).toBeNull();
  });
});

describe('home account card (Ruling 127)', () => {
  it('total outstanding, and overdue only when there is any', () => {
    expect(m.accountLines({ outstanding: '85000.00', overdue: '80000.00' })).toEqual([
      { label: 'Total outstanding', money: '85000.00' },
      { label: 'Overdue', money: '80000.00', bad: true },
    ]);
    expect(m.accountLines({ outstanding: '-2500.00', overdue: '0.00' })).toEqual([
      { label: 'Total outstanding', money: '-2500.00' },
    ]);
  });

  it('home has no money band, ageing bar or number cards; outstanding has them', () => {
    const dir = join(import.meta.dirname, '../src/account');
    const home = readFileSync(join(dir, 'HomeScreen.tsx'), 'utf8');
    const outst = readFileSync(join(dir, 'OutstandingScreen.tsx'), 'utf8');
    expect(home).not.toMatch(/AgeingBar|glanceCards|BigAmount/);
    expect(home).toMatch(/View outstanding/);
    expect(outst).toMatch(/<AgeingBar/);
    expect(outst).toMatch(/glanceCards\(/);
  });
});

describe('wording rules', () => {
  const dir = join(import.meta.dirname, '../src');
  const files = [
    'Home.tsx',
    ...readdirSync(join(dir, 'account')).map((f) => join('account', f)),
  ].map((f) => [f, readFileSync(join(dir, f), 'utf8')] as const);
  /** The text a person can read: string literals and JSX text. */
  const words = (src: string) =>
    [...src.matchAll(/'([^'\n]*)'|`([^`]*)`|>([^<>{}]+)</g)]
      .map((x) => x[1] ?? x[2] ?? x[3] ?? '')
      .join(' | ');

  it('never offers ordering, paying, chat, stock, delivery or a credit limit (Ruling 58)', () => {
    for (const [f, src] of files) {
      // Ruling 197: MessageSettings names WhatsApp and is shown only when message alerts are on
      // (refused in the pilot); every other word rule holds for it too.
      const chat = f === join('account', 'MessageSettings.tsx') ? '' : 'whatsapp|';
      // Ruling 213 (amends 135): a documents.pdf row without a PDF says "PDF not available yet";
      // that one phrase is about the file, not goods, so it alone is allowed.
      // Ruling 349: a ledger row whose document is not in the portal says "Details not available
      // for this document"; about the document, not goods, so it too is allowed.
      const said = words(src)
        .replace(/PDF not available yet/g, '')
        .replace(/Details not available for this document/g, '');
      // Ruling 345 (owner 23-11-2026): the document detail shows the invoice's delivery, so it
      // alone may say "delivery"; every other rule holds for it.
      const deliver = f === join('account', 'DocumentDetail.tsx') ? '' : '|deliver';
      expect(said, f).not.toMatch(
        new RegExp(
          `credit limit|available credit|pay now|${chat}reorder|coming soon|\\bstock\\b|availab${deliver}|\\border\\b`,
          'i',
        ),
      );
      expect(src, f).not.toMatch(/wa\.me|whatsapp:/i);
    }
  });

  it('the ledger screen never speaks of dues or ageing', () => {
    const src = readFileSync(join(dir, 'account', 'LedgerScreen.tsx'), 'utf8');
    expect(words(src)).not.toMatch(/overdue|\bdue\b|ageing|aging/i);
  });

  it('the documents screen has no open amount; a PDF only for PDF roles on rows with one', () => {
    const src = readFileSync(join(dir, 'account', 'DocumentsScreen.tsx'), 'utf8');
    expect(words(src)).not.toMatch(/download|balance/i);
    expect(src).toMatch(/\{mayPdf && x\.pdf && \(/);
    const home = readFileSync(join(dir, 'Home.tsx'), 'utf8');
    expect(home).toMatch(/mayPdf=\{can\(me\.role, 'documents\.pdf'\)\}/);
    expect(home).toMatch(/mayPdf=\{can\(me\.role, 'ledger\.pdf'\)\}/);
  });
});
