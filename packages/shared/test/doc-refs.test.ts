import { describe, expect, it } from 'vitest';
import {
  DOC_MISSING,
  OPENING_CHEQUES_LABEL,
  OPENING_OPEN_LABEL,
  can,
  docRowOpens,
  docSearchPath,
  openItemOpens,
  pickDoc,
  type DocRef,
  type OpenItem,
} from '../src/index.js';

const line = (over: Partial<DocRef> = {}): DocRef => ({ code: 'IN', number: '250012', ...over });

describe('a row names its document (Rulings 349, 385)', () => {
  it('IN, CN and GR open for a role with the detail; RCT, JE and no code never', () => {
    for (const code of ['IN', 'CN', 'GR'] as const)
      expect(docRowOpens(line({ code }), true), code).toBe(true);
    for (const code of ['RCT', 'JE', null] as const)
      expect(docRowOpens(line({ code }), true), String(code)).toBe(false);
    expect(docRowOpens(line(), false)).toBe(false);
  });

  it('only the roles that may read the detail (documents.pdf): never the viewer', () => {
    expect(docRowOpens(line(), can('viewer', 'documents.pdf'))).toBe(false);
    expect(docRowOpens(line(), can('accounts', 'documents.pdf'))).toBe(true);
    expect(docRowOpens(line(), can('owner', 'documents.pdf'))).toBe(true);
  });

  it('finds by type and number; an unsearchable number is not sent', () => {
    expect(docSearchPath(line())).toBe('/documents?type=IN&q=250012');
    expect(docSearchPath(line({ code: 'CN', number: 'CN/26-27/7' }))).toBe(
      '/documents?type=CN&q=CN%2F26-27%2F7',
    );
    expect(docSearchPath(line({ number: 'A B' }))).toBeNull();
    expect(docSearchPath(line({ code: 'RCT' }))).toBeNull();
  });

  it('picks the exact document only; a prefix match or two hits is not it', () => {
    const a = { code: 'IN', number: '250012' };
    const b = { code: 'IN', number: '2500120' };
    expect(pickDoc([b, a], line())).toBe(a);
    expect(pickDoc([b], line())).toBeNull();
    expect(pickDoc([{ code: 'CN', number: '250012' }], line())).toBeNull();
    expect(pickDoc([a, { ...a }], line())).toBeNull();
    expect(DOC_MISSING).toBe('Details not available for this document');
  });
});

describe('Outstanding rows open their document (Ruling 385)', () => {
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

  it('an IN, CN or GR open item opens for a documents.pdf role', () => {
    for (const code of ['IN', 'CN', 'GR'] as const)
      expect(openItemOpens(item({ code }), true), code).toBe(true);
    expect(docSearchPath(item())).toBe('/documents?type=IN&q=105067');
    expect(docSearchPath(item({ code: 'CN', number: '77' }))).toBe('/documents?type=CN&q=77');
    const a = { code: 'IN', number: '105067' };
    expect(pickDoc([{ code: 'IN', number: '1050670' }, a], item())).toBe(a);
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

describe('Ruling 399: the ledger names are gone', () => {
  it('no ledger helper is exported any more', async () => {
    const mod: Record<string, unknown> = await import('../src/index.js');
    for (const name of [
      'ledgerRowOpens',
      'ledgerDocPath',
      'pickLedgerDoc',
      'LEDGER_DOC_MISSING',
      'LEDGER_DOC_FAILED',
      'LedgerResponse',
      'LedgerStatement',
      'LedgerLine',
      'LedgerQuery',
      'ledgerTally',
      'ledgerCounts',
      'receiptsOf',
      'ledgerParticulars',
      'ledgerLastDay',
    ])
      expect(mod[name], name).toBeUndefined();
  });
});
