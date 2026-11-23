import { describe, expect, it } from 'vitest';
import {
  DOC_MISSING,
  LEDGER_DOC_MISSING,
  OPENING_CHEQUES_LABEL,
  OPENING_OPEN_LABEL,
  can,
  docRowOpens,
  docSearchPath,
  openItemOpens,
  pickDoc,
  ledgerDocPath,
  ledgerRowOpens,
  pickLedgerDoc,
  type LedgerLine,
  type OpenItem,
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

describe('Outstanding rows open their document like ledger rows (Ruling 385)', () => {
  const item = (over: Partial<OpenItem> = {}): OpenItem => ({
    id: '5f1e2d3c-4b5a-4968-8776-000000000001',
    kind: 'document',
    code: 'IN',
    number: '105067',
    postedOn: '2026-10-28',
    dueOn: '2026-12-12',
    overdueDays: null,
    amount: '271800.00',
    open: '271800.00',
    cheque: null,
    ...over,
  });

  it('an IN, CN or GR open item opens for a documents.pdf role; the same helpers as the ledger', () => {
    for (const code of ['IN', 'CN', 'GR'] as const)
      expect(openItemOpens(item({ code }), true), code).toBe(true);
    expect(docSearchPath(item())).toBe('/documents?type=IN&q=105067');
    expect(docSearchPath(item({ code: 'CN', number: '77' }))).toBe('/documents?type=CN&q=77');
    const a = { code: 'IN', number: '105067' };
    expect(pickDoc([{ code: 'IN', number: '1050670' }, a], item())).toBe(a);
    expect(ledgerRowOpens).toBe(docRowOpens);
    expect(LEDGER_DOC_MISSING).toBe(DOC_MISSING);
  });

  it("a viewer's rows (no documents.pdf) never open", () => {
    expect(openItemOpens(item(), can('viewer', 'documents.pdf'))).toBe(false);
    expect(openItemOpens(item(), can('accounts', 'documents.pdf'))).toBe(true);
  });

  it('cheques in hand, receipts, journals and the rolled-up opening lines stay plain', () => {
    expect(
      openItemOpens(
        item({ kind: 'cheque', code: null, cheque: { number: '000123', bank: null, date: null } }),
        true,
      ),
    ).toBe(false);
    expect(openItemOpens(item({ kind: 'cheque', code: 'RCT' }), true)).toBe(false);
    expect(openItemOpens(item({ code: 'JE' }), true)).toBe(false);
    expect(openItemOpens(item({ code: 'RCT' }), true)).toBe(false);
    expect(openItemOpens(item({ number: OPENING_OPEN_LABEL }), true)).toBe(false);
    expect(openItemOpens(item({ number: OPENING_CHEQUES_LABEL }), true)).toBe(false);
  });
});
