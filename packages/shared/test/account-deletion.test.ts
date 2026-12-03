import { describe, expect, it } from 'vitest';
import {
  ACCOUNT_DELETION_STATE_TEXT,
  OTP_LENGTH,
  ACCOUNT_DELETION_STATUS_LABELS,
  AccountDeletionCreate,
  AccountDeletionPush,
  AccountDeletionStatusAnswer,
  AccountDeletionStatusEntry,
  accountDeletionErrorText,
  accountDeletionNoteProblem,
  accountDeletionRef,
  cleanAccountDeletionNote,
  isAccountDeletionOpen,
} from '../src/index.js';

const ID = '00000000-0000-4000-8000-0000000000c1';
const push = {
  v: 1,
  kind: 'account_deletion_request',
  id: ID,
  personRef: 'PU-00001',
  name: 'Partner One',
  mobileLast4: '1234',
  firms: [{ cardCode: 'C00012', role: 'owner' }],
  lastOwnerOf: [],
  source: 'web',
  reason: null,
  createdAt: '2026-12-01T06:00:00.000Z',
};

describe('"Delete my account" shapes (Ruling 501)', () => {
  it('the push is strict: no extra key, the last 4 digits only, at most 10 firms, a note of 1-500', () => {
    expect(AccountDeletionPush.safeParse(push).success).toBe(true);
    expect(AccountDeletionPush.safeParse({ ...push, mobile: '+919876543210' }).success).toBe(false);
    expect(AccountDeletionPush.safeParse({ ...push, mobileLast4: '+9198' }).success).toBe(false);
    expect(AccountDeletionPush.safeParse({ ...push, mobileLast4: '12345' }).success).toBe(false);
    expect(AccountDeletionPush.safeParse({ ...push, firms: [] }).success).toBe(false);
    expect(
      AccountDeletionPush.safeParse({
        ...push,
        firms: Array.from({ length: 11 }, (_, i) => ({ cardCode: `C${i}`, role: 'viewer' })),
      }).success,
    ).toBe(false);
    expect(AccountDeletionPush.safeParse({ ...push, reason: '' }).success).toBe(false);
    expect(AccountDeletionPush.safeParse({ ...push, reason: 'x'.repeat(501) }).success).toBe(false);
    expect(AccountDeletionPush.safeParse({ ...push, source: 'sms' }).success).toBe(false);
  });

  it('a status entry carries a reason with a rejection and with nothing else', () => {
    const e = { id: ID, personRef: 'PU-1', statusAt: '2026-12-01T06:00:00.000Z' };
    for (const s of ['requested', 'in_review', 'approved', 'cancelled'])
      expect(AccountDeletionStatusEntry.safeParse({ ...e, status: s, reason: null }).success).toBe(
        true,
      );
    expect(
      AccountDeletionStatusEntry.safeParse({ ...e, status: 'approved', reason: 'x' }).success,
    ).toBe(false);
    expect(
      AccountDeletionStatusEntry.safeParse({ ...e, status: 'rejected', reason: null }).success,
    ).toBe(false);
    expect(
      AccountDeletionStatusEntry.safeParse({ ...e, status: 'rejected', reason: 'No' }).success,
    ).toBe(true);
    expect(
      AccountDeletionStatusAnswer.safeParse({
        v: 1,
        kind: 'account_deletion_status',
        generatedAt: '2026-12-01T06:00:00.000Z',
        requests: [],
        unknown: [],
        extra: 1,
      }).success,
    ).toBe(false);
  });

  it('the deletion code is exactly as long as the login code (OTP_LENGTH, 6)', () => {
    const digits = (n: number) => '1'.repeat(n);
    expect(AccountDeletionCreate.safeParse({ code: digits(OTP_LENGTH) }).success).toBe(true);
    expect(AccountDeletionCreate.safeParse({ code: digits(OTP_LENGTH + 1) }).success).toBe(false);
    expect(AccountDeletionCreate.safeParse({ code: digits(OTP_LENGTH - 1) }).success).toBe(false);
    expect(AccountDeletionCreate.safeParse({ code: '12345678' }).success).toBe(false);
  });

  it('the partner body is the code and an optional note, nothing else', () => {
    expect(AccountDeletionCreate.safeParse({ code: '123456' }).success).toBe(true);
    expect(AccountDeletionCreate.safeParse({ code: '123456', note: 'x' }).success).toBe(true);
    for (const bad of [{ code: '1234567' }, { code: 'abcdefgh' }, { code: '123456', personId: ID }])
      expect(AccountDeletionCreate.safeParse(bad).success).toBe(false);
  });

  it('the note is cleaned plain text', () => {
    expect(cleanAccountDeletionNote('  a \u0007 b\r\n\r\n\r\nc ')).toBe('a b\n\nc');
    expect(cleanAccountDeletionNote('   ')).toBeNull();
    expect(accountDeletionNoteProblem('x'.repeat(501))).toBe('too_long');
    expect(accountDeletionNoteProblem('x'.repeat(500))).toBeNull();
  });

  it('words: every state has a label and a line; the reference; open states; error text', () => {
    for (const s of ['requested', 'in_review', 'rejected', 'approved', 'cancelled'] as const) {
      expect(ACCOUNT_DELETION_STATUS_LABELS[s]).toBeTruthy();
      expect(ACCOUNT_DELETION_STATE_TEXT[s]).toBeTruthy();
    }
    expect(ACCOUNT_DELETION_STATE_TEXT.requested).toContain('Usually done within 30 days.');
    expect(accountDeletionRef(ID)).toBe('AD-00000000');
    expect(isAccountDeletionOpen('requested')).toBe(true);
    expect(isAccountDeletionOpen('in_review')).toBe(true);
    expect(isAccountDeletionOpen('rejected')).toBe(false);
    expect(accountDeletionErrorText('deletion_open')).toContain('already have a request');
    expect(accountDeletionErrorText('anything_else')).toContain('Not sent');
  });
});
