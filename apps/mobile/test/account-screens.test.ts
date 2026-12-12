import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { createElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import {
  OPENING_CHEQUES_LABEL,
  OPENING_OPEN_LABEL,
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
    // the old tabs are now pages over You; Ruling 399: no Ledger page for any role;
    // Ruling 400: every role keeps a Wish List; Ruling 401: Letters for Owner and Purchaser only.
    expect(m.youPagesFor()).toEqual(['outstanding', 'documents', 'wishlist']);
    expect(m.youPagesFor('owner')).toEqual([
      'outstanding',
      'documents',
      'wishlist',
      'letters',
      'schemes',
    ]);
    expect(m.youPagesFor('purchaser')).toEqual([
      'outstanding',
      'documents',
      'wishlist',
      'letters',
      'schemes',
    ]);
    expect(m.youPagesFor('accounts')).toEqual(['outstanding', 'documents', 'wishlist']);
    expect(m.youPagesFor('viewer')).toEqual(['outstanding', 'documents', 'wishlist']);
  });

  it('the You page buttons: Your Orders as ordering allows; Ruling 399: never a Ledger button', () => {
    expect(m.youButtons('owner', true)).toEqual([
      'orders',
      'outstanding',
      'documents',
      'wishlist',
      'letters',
      'schemes',
    ]);
    expect(m.youButtons('purchaser', true)).toEqual([
      'orders',
      'outstanding',
      'documents',
      'wishlist',
      'letters',
      'schemes',
    ]);
    expect(m.youButtons('accounts', false)).toEqual(['outstanding', 'documents', 'wishlist']);
    expect(m.youButtons('viewer', false)).toEqual(['outstanding', 'documents', 'wishlist']);
    expect(m.youPageOf('outstanding')).toBe('outstanding');
    expect(m.youPageOf('wishlist')).toBe('wishlist');
    expect(m.youPageOf('letters')).toBe('letters');
    expect(Object.keys(m.PAGE_LABEL)).toEqual([
      'outstanding',
      'documents',
      'wishlist',
      'letters',
      'schemes',
    ]);
    expect(m.youPageOf('schemes')).toBe('schemes');
    expect(m.youPageOf('account')).toBeNull();
  });

  it('the Cart tab carries a small logo-orange count of its lines', () => {
    const tree = (TabBar as (p: object) => ReturnType<typeof createElement>)({
      tabs: m.tabsFor('owner', true),
      current: 'home',
      onPick: vi.fn(),
      cartUnits: 3,
    });
    const els = walk(tree);
    const badges = els.filter((e) => e.props['testID'] === 'tab-badge');
    expect(badges).toHaveLength(1);
    expect(flatten(badges[0]?.props['style'] as never)['backgroundColor']).toBe('#F49A0F');
    const cart = els.find((e) => e.props['accessibilityLabel'] === 'Cart, 3 items');
    expect(cart).toBeDefined();
    const none = (TabBar as (p: object) => ReturnType<typeof createElement>)({
      tabs: m.tabsFor('owner', true),
      current: 'cart',
      onPick: vi.fn(),
      cartUnits: 0,
    });
    expect(walk(none).filter((e) => e.props['testID'] === 'tab-badge')).toHaveLength(0);
  });

  it('marks the open tab with a light logo-orange pill behind it and a bold label (home hero redesign 11-12, iOS pill)', () => {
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
      top: 6,
      bottom: 6,
      borderRadius: 26,
      backgroundColor: '#FDEBD3',
    });
    // the other labels black (#171717); the open one ink and bold
    const labels = els
      .filter((e) => e.type === 'Text')
      .map((e) => flatten(e.props['style'] as never));
    expect(labels.filter((x) => x['color'] === '#171717')).toHaveLength(3);
    expect(labels.filter((x) => x['color'] === '#0F1111')).toHaveLength(1);
    expect(labels.filter((x) => x['fontFamily'] === 'Inter_700Bold')).toHaveLength(1);
    // the floating pill sits above the home indicator (the inset less 6)
    expect(
      flatten((tree.props as Record<string, unknown>)['style'] as never)['paddingBottom'],
    ).toBe(28);
  });
});

describe('period presets (Ruling 212)', () => {
  it('presets end yesterday or today, held inside the window (Ruling 212)', () => {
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

  it('overdue, due in 7 days and cheques in hand; Ruling 399: no last payment card', () => {
    const cards = m.glanceCards(o, TODAY);
    expect(cards.map((c) => c.title)).toEqual(['Overdue', 'Due in 7 days', 'Cheques in hand']);
    expect(cards[0]).toMatchObject({ bad: true, note: 'oldest 18 days' });
    expect(cards[1]?.note).toBe('1 bill, next 25-11');
    expect(cards[2]).toMatchObject({ value: { count: 1 }, note: '₹15,000' });
    expect(cards.map((c) => c.to)).not.toContain('ledger');
  });
});

describe('rolled lines (Ruling 98)', () => {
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

  it('Ruling 399: no ledger tie line any more', () => {
    expect((m as Record<string, unknown>)['ledgerTieLine']).toBeUndefined();
    expect((m as Record<string, unknown>)['ledgerRows']).toBeUndefined();
  });
});

describe('home account card (Ruling 127)', () => {
  it('Total Receivable, and overdue only when there is any', () => {
    const pick = (l: { label: string; money: string; bad?: boolean }[]) =>
      l.map((x) => [x.label, x.money, x.bad === true]);
    expect(pick(m.accountLines({ outstanding: '85000.00', overdue: '80000.00' }))).toEqual([
      ['Total Receivable', '85000.00', false],
      ['Overdue', '80000.00', true],
    ]);
    expect(pick(m.accountLines({ outstanding: '-2500.00', overdue: '0.00' }))).toEqual([
      ['Total Receivable', '-2500.00', false],
    ]);
  });

  it('review P1 (Ruling 431(k) wording): bills, less credits, giving the total; then overdue', () => {
    // the summary's overdue (68,000) is net of a 12,000 receipt not yet set off; the total stays
    const lines = m.accountLines(
      { outstanding: '85000.00', overdue: '68000.00' },
      { overdue: '80000.00', credits: '-12000.00', total: '85000.00' },
    );
    expect(lines.map((x) => [x.label, x.money])).toEqual([
      ['Bills', '97000.00'],
      ['Less credits to adjust', '12000.00'],
      ['Total Receivable', '85000.00'],
      ['Overdue, of the bills', '80000.00'],
    ]);
    expect(
      m.accountLines(
        { outstanding: '85000.00', overdue: '80000.00' },
        { overdue: '80000.00', credits: '0.00', total: '85000.00' },
      ),
    ).toHaveLength(2);
  });

  it('home has no money band, ageing bar or number cards; outstanding has them', () => {
    const dir = join(import.meta.dirname, '../src/account');
    const home = readFileSync(join(dir, 'HomeScreen.tsx'), 'utf8');
    const outst = readFileSync(join(dir, 'OutstandingScreen.tsx'), 'utf8');
    expect(home).not.toMatch(/AgeingBar|glanceCards|BigAmount/);
    expect(home).toMatch(/View Total Receivable/);
    expect(outst).toMatch(/<AgeingBar/);
    expect(outst).toMatch(/glanceCards\(/);
  });
});

describe('wording rules', () => {
  const dir = join(import.meta.dirname, '../src');
  const files = [
    'Home.tsx',
    ...readdirSync(join(dir, 'account')).map((f) => join('account', f)),
    // Plan 15: the phone's push switch sits in the Alerts settings.
    join('push', 'PushSwitch.tsx'),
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
      // Ruling 385: a row whose document is not in the portal says "Details not available
      // for this document"; about the document, not goods, so it too is allowed.
      // Plan 15 (Ruling 319): the push help line says a notice names "the order" (an order
      // notice, plan 13); that phrase alone is allowed, as on the web.
      const said = words(src)
        .replace(/PDF not available yet/g, '')
        .replace(/Details not available for this document/g, '')
        .replace(/the document, the order or the brand/g, '');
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

  it('Ruling 399: no ledger screen, and no screen asks for the ledger or says "ledger"', () => {
    expect(readdirSync(join(dir, 'account'))).not.toContain('LedgerScreen.tsx');
    for (const [f, src] of files) {
      expect(src, f).not.toMatch(/['`]\/ledger/);
      // icons.tsx holds icon names only ('statement' is the STMT glyph), never words shown.
      if (f === join('account', 'icons.tsx')) continue;
      expect(words(src), f).not.toMatch(/\bledger\b|\bstatements?\b/i);
    }
  });

  it('the documents screen has no open amount; a PDF only for PDF roles on rows with one', () => {
    const src = readFileSync(join(dir, 'account', 'DocumentsScreen.tsx'), 'utf8');
    expect(words(src)).not.toMatch(/download|balance/i);
    expect(src).toMatch(/\{mayPdf && x\.pdf && \(/);
    const home = readFileSync(join(dir, 'Home.tsx'), 'utf8');
    expect(home).toMatch(/mayPdf=\{can\(me\.role, 'documents\.pdf'\)\}/);
    expect(home).not.toMatch(/ledger\.pdf/);
  });
});
