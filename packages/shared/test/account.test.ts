import { describe, expect, test } from 'vitest';
import {
  AccountSummaryResponse,
  DocumentsQuery,
  Money,
  OPENING_CHEQUES_LABEL,
  OutstandingResponse,
} from '../src/index.js';

const asOf = '2026-11-20T10:00:00.000Z';

describe('account contracts', () => {
  test('summary has no credit limit keys', () => {
    const r = AccountSummaryResponse.parse({
      data: {
        outstanding: '100.00',
        overdue: '0.00',
        dueIn7: '10.00',
        firm: { name: 'Test Firm', cardCode: 'C1' },
        creditLimit: '5000.00',
        available: '4900.00',
      },
      asOf,
    });
    expect(Object.keys(r.data)).toEqual(['outstanding', 'overdue', 'dueIn7', 'firm']);
  });

  test('money must have two decimals', () => {
    expect(Money.safeParse('1.50').success).toBe(true);
    expect(Money.safeParse('-1.50').success).toBe(true);
    for (const bad of ['1.5', '1', '1.505', '1,000.00', 'x', '']) {
      expect(Money.safeParse(bad).success).toBe(false);
    }
    const o = {
      overdue: '0.00',
      dueIn7: '0.00',
      dueLater: '0.00',
      chequesInHand: '0.00',
      total: '0.5',
      items: [],
    };
    expect(OutstandingResponse.safeParse({ data: o, asOf }).success).toBe(false);
  });

  test("Ruling 399: outstanding carries no ledger figure; an old API's one is dropped", () => {
    const o = {
      overdue: '10.00',
      dueIn7: '0.00',
      dueLater: '0.00',
      chequesInHand: '5.00',
      total: '15.00',
      items: [],
    };
    expect(OutstandingResponse.parse({ data: o, asOf }).data).toEqual(o);
    const old = OutstandingResponse.parse({
      data: { ...o, ledgerBalance: '10.00', tiesToLedger: true },
      asOf,
    });
    expect(Object.keys(old.data).sort()).toEqual([
      'chequesInHand',
      'dueIn7',
      'dueLater',
      'items',
      'overdue',
      'total',
    ]);
    expect(OPENING_CHEQUES_LABEL).toBe('Cheques in hand (before 1-Apr-2026)');
  });

  test('documents query refuses unknown keys and bad search', () => {
    expect(DocumentsQuery.safeParse({ type: 'IN', q: 'AB/12-3' }).success).toBe(true);
    expect(DocumentsQuery.safeParse({}).success).toBe(true);
    expect(DocumentsQuery.safeParse({ firm: 'x' }).success).toBe(false);
    expect(DocumentsQuery.safeParse({ type: 'RCT' }).success).toBe(false);
    expect(DocumentsQuery.safeParse({ q: "a'b" }).success).toBe(false);
    expect(DocumentsQuery.safeParse({ q: 'a'.repeat(21) }).success).toBe(false);
    expect(DocumentsQuery.safeParse({ q: '' }).success).toBe(false);
  });
});
