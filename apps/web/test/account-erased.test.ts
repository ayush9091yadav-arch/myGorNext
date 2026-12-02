import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AccountDeletionRequest } from '@mygronext/shared';

// Security review 02-12-2026, L5: an approved deletion drops what the browser holds at once.
const clearAccountCache = vi.hoisted(() => vi.fn());
vi.mock('../src/account/useAccountQuery', () => ({ clearAccountCache }));
const { followDeletionState } = await import('../src/account/erased');

const read = (p: string) => readFileSync(resolve(process.cwd(), '../..', p), 'utf8');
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

beforeEach(() => vi.clearAllMocks());

describe('an approved deletion clears the browser at once (security review L5)', () => {
  it('only "approved" clears the account cache (and with it usage and the delivery choice)', () => {
    for (const st of ['requested', 'in_review', 'rejected', 'cancelled'] as const)
      followDeletionState(request(st));
    followDeletionState(null);
    expect(clearAccountCache).not.toHaveBeenCalled();
    followDeletionState(request('approved'));
    expect(clearAccountCache).toHaveBeenCalledOnce();
  });

  it('every read of the deletion state goes through it', () => {
    for (const f of [
      'apps/web/src/account/DeleteAccount.tsx',
      'apps/web/src/account/Devices.tsx',
    ]) {
      const s = read(f);
      const reads = s.split("apiGet('/me/account-deletion', AccountDeletionState)").length - 1;
      expect(reads, f).toBeGreaterThan(0);
      expect(s.split('followDeletionState(').length - 1, f).toBe(reads);
    }
  });
});
