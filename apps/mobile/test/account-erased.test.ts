import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AccountDeletionRequest } from '@mygronext/shared';

// Security review 02-12-2026, L5: an approved deletion wipes the phone at once.
const store = new Map<string, string>();
vi.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'W',
  getItemAsync: async (k: string) => store.get(k) ?? null,
  setItemAsync: async (k: string, v: string) => void store.set(k, v),
  deleteItemAsync: async (k: string) => void store.delete(k),
}));
const wipeOffline = vi.hoisted(() => vi.fn(async () => undefined));
const clearPdfs = vi.hoisted(() => vi.fn());
const wipeUsage = vi.hoisted(() => vi.fn());
vi.mock('../src/offline/cache', () => ({ wipeOffline }));
vi.mock('../src/account/pdf', () => ({ clearPdfs }));
vi.mock('../src/usage', () => ({ usage: { wipe: wipeUsage } }));

const { followDeletionState, setOnErased } = await import('../src/account/erased');
const { forgetErasedLogin } = await import('../src/account/forget-login');

const src = (f: string) => readFileSync(join(import.meta.dirname, '../src', f), 'utf8');
const request = (status: AccountDeletionRequest['status']): AccountDeletionRequest => ({
  id: '5c2a0a2c-2a6d-4c76-9f2a-3c4d5e6f7081',
  ref: 'AD-5C2A0A2C',
  status,
  cancelling: false,
  handover: 'received',
  reason: status === 'rejected' ? 'Open invoices' : null,
  unseen: false,
  createdAt: '2026-12-01T06:00:00.000Z',
  statusAt: '2026-12-01T06:00:00.000Z',
});

beforeEach(() => {
  store.clear();
  vi.clearAllMocks();
  setOnErased(null);
});

describe('an approved deletion wipes the phone at once (security review L5)', () => {
  it('only "approved" calls the wipe; every other state leaves the phone alone', () => {
    const wipe = vi.fn();
    setOnErased(wipe);
    for (const st of ['requested', 'in_review', 'rejected', 'cancelled'] as const)
      followDeletionState(request(st));
    followDeletionState(null);
    followDeletionState(undefined);
    expect(wipe).not.toHaveBeenCalled();
    followDeletionState(request('approved'));
    expect(wipe).toHaveBeenCalledOnce();
  });

  it('the wipe drops the offline copies, PDFs and usage, the session AND the trusted-device token', async () => {
    store.set('sid', 's1');
    store.set('tdid', 'd1');
    store.set('ock', 'k1');
    await forgetErasedLogin();
    expect(wipeOffline).toHaveBeenCalledOnce();
    expect(clearPdfs).toHaveBeenCalledOnce();
    expect(wipeUsage).toHaveBeenCalledOnce();
    expect(store.has('sid')).toBe(false);
    expect(store.has('tdid')).toBe(false);
  });

  it('every read of the deletion state goes through it, and the session registers the wipe', () => {
    for (const f of ['account/DeleteAccountScreen.tsx', 'account/AccountScreen.tsx']) {
      const s = src(f);
      const reads = s.split("apiGet('/me/account-deletion', AccountDeletionState)").length - 1;
      expect(reads, f).toBeGreaterThan(0);
      expect(s.split('followDeletionState(').length - 1, f).toBe(reads);
    }
    const session = src('session.tsx');
    expect(session).toMatch(/setOnErased\(\(\) => \{[\s\S]*forgetErasedLogin\(\)/);
    expect(session).toContain('setOnErased(null)');
  });
});
