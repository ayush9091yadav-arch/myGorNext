import { describe, expect, it } from 'vitest';
import {
  LEDGER_DOC_MISSING,
  can,
  ledgerDocPath,
  ledgerRowOpens,
  pickLedgerDoc,
  type LedgerLine,
} from '../src/index.js';

const line = (over: Partial<LedgerLine> = {}): LedgerLine => ({
  date: '2026-11-02',
  code: 'IN',
  number: '250012',
  narration: '',
  debit: '100.00',
  credit: '0.00',
  balance: '100.00',
  cancelled: false,
  ...over,
});

describe('ledger rows open their document (Ruling 349)', () => {
  it('IN, CN and GR open for a role with the detail; RCT, JE and no code never', () => {
    for (const code of ['IN', 'CN', 'GR'] as const)
      expect(ledgerRowOpens(line({ code }), true), code).toBe(true);
    for (const code of ['RCT', 'JE', null] as const)
      expect(ledgerRowOpens(line({ code }), true), String(code)).toBe(false);
    expect(ledgerRowOpens(line(), false)).toBe(false);
  });

  it('only the roles that may read the detail (documents.pdf): never the viewer', () => {
    expect(ledgerRowOpens(line(), can('viewer', 'documents.pdf'))).toBe(false);
    expect(ledgerRowOpens(line(), can('accounts', 'documents.pdf'))).toBe(true);
    expect(ledgerRowOpens(line(), can('owner', 'documents.pdf'))).toBe(true);
  });

  it('finds by type and number; an unsearchable number is not sent', () => {
    expect(ledgerDocPath(line())).toBe('/documents?type=IN&q=250012');
    expect(ledgerDocPath(line({ code: 'CN', number: 'CN/26-27/7' }))).toBe(
      '/documents?type=CN&q=CN%2F26-27%2F7',
    );
    expect(ledgerDocPath(line({ number: 'A B' }))).toBeNull();
    expect(ledgerDocPath(line({ code: 'RCT' }))).toBeNull();
  });

  it('picks the exact document only; a prefix match or two hits is not it', () => {
    const a = { code: 'IN', number: '250012' };
    const b = { code: 'IN', number: '2500120' };
    expect(pickLedgerDoc([b, a], line())).toBe(a);
    expect(pickLedgerDoc([b], line())).toBeNull();
    expect(pickLedgerDoc([{ code: 'CN', number: '250012' }], line())).toBeNull();
    expect(pickLedgerDoc([a, { ...a }], line())).toBeNull();
    expect(LEDGER_DOC_MISSING).toBe('Details not available for this document');
  });
});
