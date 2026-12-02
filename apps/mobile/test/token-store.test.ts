import { beforeEach, describe, expect, it, vi } from 'vitest';

const store = new Map<string, string>();
const setItemAsync = vi.fn(async (k: string, v: string, ...opts: unknown[]) => {
  void opts;
  store.set(k, v);
});
const getItemAsync = vi.fn(async (k: string, ...opts: unknown[]) => {
  void opts;
  return store.get(k) ?? null;
});
const deleteItemAsync = vi.fn(async (k: string, ...opts: unknown[]) => {
  void opts;
  store.delete(k);
});
vi.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'WUTDO',
  AFTER_FIRST_UNLOCK: 'AFU',
  setItemAsync,
  getItemAsync,
  deleteItemAsync,
}));

const { tokenStore } = await import('../src/auth/token-store');

beforeEach(() => {
  store.clear();
  vi.clearAllMocks();
});

describe('tokenStore', () => {
  it('token store uses WHEN_UNLOCKED_THIS_DEVICE_ONLY', async () => {
    await tokenStore.setSession('s1');
    await tokenStore.setDevice('d1');
    await tokenStore.getSession();
    await tokenStore.getDevice();
    await tokenStore.clear();
    for (const fn of [setItemAsync, getItemAsync, deleteItemAsync])
      for (const call of fn.mock.calls)
        expect(call.at(-1)).toEqual({ keychainAccessible: 'WUTDO' });
  });

  it('keeps the session as sid and the device as tdid', async () => {
    await tokenStore.setSession('s1');
    await tokenStore.setDevice('d1');
    expect([...store.entries()]).toEqual([
      ['sid', 's1'],
      ['tdid', 'd1'],
    ]);
    expect(await tokenStore.getSession()).toBe('s1');
    expect(await tokenStore.getDevice()).toBe('d1');
  });

  it('forgetDevice() drops the trusted-device token (an erased login only, review L5)', async () => {
    await tokenStore.setSession('s1');
    await tokenStore.setDevice('d1');
    await tokenStore.forgetDevice();
    expect(await tokenStore.getDevice()).toBeNull();
    expect(await tokenStore.getSession()).toBe('s1');
    expect(deleteItemAsync.mock.calls.at(-1)?.at(-1)).toEqual({ keychainAccessible: 'WUTDO' });
  });

  it('clear() drops the session and keeps the trusted-device token', async () => {
    await tokenStore.setSession('s1');
    await tokenStore.setDevice('d1');
    await tokenStore.clear();
    expect(await tokenStore.getSession()).toBeNull();
    expect(await tokenStore.getDevice()).toBe('d1');
  });

  it('a keychain read failure reads as no token', async () => {
    getItemAsync.mockRejectedValueOnce(new Error('keychain'));
    expect(await tokenStore.getSession()).toBeNull();
  });
});
