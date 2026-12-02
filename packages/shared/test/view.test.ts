import { describe, expect, test } from 'vitest';
import {
  ageingOf,
  creditsOf,
  dueBadge,
  dueThisWeek,
  groupByMonth,
  monthLabel,
  bucketOpenItems,
  openGroupOf,
  openSplit,
  owedItems,
  shortInr,
  statusBadge,
  sumMoney,
  type OpenItem,
} from '../src/index.js';

const TODAY = '2026-11-20';
let n = 0;
const item = (over: Partial<OpenItem>): OpenItem => {
  n += 1;
  return {
    id: `5f1e2d3c-4b5a-4968-8776-${String(n).padStart(12, '0')}`,
    kind: 'document',
    code: 'IN',
    number: String(1000 + n),
    postedOn: '2026-10-01',
    dueOn: '2026-11-30',
    overdueDays: null,
    amount: '100.00',
    open: '100.00',
    cheque: null,
    ...over,
  };
};

describe('view helpers', () => {
  test('shortInr: lakh and crore spelt so they never read as credit', () => {
    expect(shortInr('805385.99')).toBe('₹8.05 L');
    expect(shortInr('2667706.00')).toBe('₹26.68 L');
    expect(shortInr('-200000.00')).toBe('₹2.00 L');
    expect(shortInr('12000000.00')).toBe('₹1.20 crore');
    expect(shortInr('45000.49')).toBe('₹45,000');
    expect(shortInr('45000.50')).toBe('₹45,001');
    expect(shortInr('0.00')).toBe('₹0');
  });

  test('ageing buckets by days past due; credits and cheques left out', () => {
    const a = ageingOf(
      [
        item({ dueOn: '2026-11-25', open: '10.00' }), // not due
        item({ dueOn: '2026-11-20', open: '20.00' }), // due today: 1-30
        item({ dueOn: '2026-10-21', open: '30.00' }), // 30 days
        item({ dueOn: '2026-10-20', open: '40.00' }), // 31 days
        item({ dueOn: '2026-08-22', open: '50.00' }), // 90 days
        item({ dueOn: '2026-08-21', open: '60.00' }), // 91 days
        item({ dueOn: null, open: '70.00' }), // rolled opening line
        item({ code: 'CN', open: '-5.00' }),
        item({ kind: 'cheque', code: null, open: '-7.00' }),
      ],
      TODAY,
    );
    expect(a).toEqual({
      notDue: '10.00',
      d1to30: '50.00',
      d31to60: '40.00',
      d61to90: '50.00',
      d90plus: '130.00',
      total: '280.00',
    });
  });

  test('credits sum negative opens; owed items sort by due date', () => {
    const items = [
      item({ number: 'b', dueOn: '2026-11-25' }),
      item({ number: 'a', dueOn: '2026-11-02' }),
      item({ number: 'o', dueOn: null }),
      item({ code: 'CN', open: '-5.00' }),
      item({ kind: 'cheque', code: null, open: '-7.50' }),
    ];
    expect(creditsOf(items)).toBe('-12.50');
    expect(owedItems(items).map((i) => i.number)).toEqual(['o', 'a', 'b']);
    expect(dueThisWeek(items, TODAY).map((i) => i.number)).toEqual(['b']);
  });

  test('open groups follow the Outstanding rule (due today is overdue)', () => {
    expect(openGroupOf(item({ dueOn: '2026-11-20' }), TODAY)).toBe('overdue');
    expect(openGroupOf(item({ dueOn: '2026-11-27' }), TODAY)).toBe('week');
    expect(openGroupOf(item({ dueOn: '2026-11-28' }), TODAY)).toBe('later');
    expect(openGroupOf(item({ open: '-1.00' }), TODAY)).toBe('credit');
    expect(openGroupOf(item({ kind: 'cheque' }), TODAY)).toBe('cheque');
  });

  test('badges', () => {
    expect(dueBadge('2026-11-08', TODAY)).toEqual({ tone: 'overdue', text: 'Overdue 12 d' });
    expect(dueBadge('2026-11-20', TODAY)).toEqual({ tone: 'overdue', text: 'Due today' });
    expect(dueBadge('2026-11-23', TODAY)).toEqual({ tone: 'soon', text: 'Due in 3 d' });
    expect(dueBadge('2026-12-02', TODAY)).toEqual({ tone: 'neutral', text: 'Due 02-12' });
    expect(statusBadge('paid', null, TODAY).text).toBe('Paid');
    expect(statusBadge('part_paid', '2026-12-02', TODAY).text).toBe('Part paid');
    expect(statusBadge('overdue', '2026-11-08', TODAY).text).toBe('Overdue 12 d');
    expect(statusBadge('credit', null, TODAY).tone).toBe('credit');
  });

  test('month groups keep order and label months', () => {
    const g = groupByMonth(
      [{ d: '2026-10-30' }, { d: '2026-11-01' }, { d: '2026-11-05' }],
      (r) => r.d,
    );
    expect(g.map((x) => [x.label, x.rows.length])).toEqual([
      ['October 2026', 1],
      ['November 2026', 2],
    ]);
    expect(monthLabel('2026-04')).toBe('April 2026');
    expect(sumMoney(['1.10', '-0.20'])).toBe('0.90');
  });

  test('review P0 51: openSplit sums each group gross, credits on their own, parts = the total', () => {
    const items = [
      item({ dueOn: '2026-08-20', open: '2445242.00', amount: '2445242.00' }), // overdue
      item({ dueOn: '2026-11-24', open: '300.00' }), // due in 7 days
      item({ dueOn: '2026-12-30', open: '400.00' }), // later
      item({ code: 'RCT', dueOn: '2026-06-19', open: '-12000.00' }), // credit to adjust
      item({ kind: 'cheque', code: null, dueOn: null, open: '500.00' }),
    ];
    const s = openSplit(items, TODAY);
    expect(s).toEqual({
      overdue: '2445242.00',
      week: '300.00',
      later: '400.00',
      credits: '-12000.00',
      cheques: '500.00',
      total: '2434442.00',
    });
    // the same total the API computes from the same items (the SAP / Sales Connect figure)
    expect(s.total).toBe(bucketOpenItems(items, TODAY).total);
    // and the API's netted Overdue is the gross one less the credits
    expect(bucketOpenItems(items, TODAY).overdue).toBe('2433242.00');
  });
});
