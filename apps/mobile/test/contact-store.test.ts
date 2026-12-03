import { beforeEach, describe, expect, it, vi } from 'vitest';

// The real store (the suite's setup replaces it for the screens): GroNext's one number is read from
// the API, remembered in the keychain for offline, and a failed read keeps the remembered one.
const get = vi.fn();
const stored = { value: null as string | null };
vi.mock('../src/api/client', () => ({ apiGet: (...a: unknown[]) => get(...a) }));
vi.mock('../src/auth/token-store', () => ({
  tokenStore: {
    getContactPhone: vi.fn(async () => stored.value),
    setContactPhone: vi.fn(async (p: string) => void (stored.value = p)),
    clearContactPhone: vi.fn(async () => void (stored.value = null)),
  },
}));

const real = async () => {
  const m = await vi.importActual<typeof import('../src/contact')>('../src/contact');
  m.resetContactPhone();
  return m;
};

describe('contact store (app)', () => {
  beforeEach(() => {
    get.mockReset();
    stored.value = null;
  });

  it('keeps the live number in the keychain', async () => {
    get.mockResolvedValue({ phone: '+917926000000' });
    const m = await real();
    m.loadContactPhone();
    await vi.waitFor(() => expect(stored.value).toBe('+917926000000'));
  });

  it('a null answer forgets the remembered number (no dead button)', async () => {
    stored.value = '+917926000000';
    get.mockResolvedValue({ phone: null });
    const m = await real();
    m.loadContactPhone();
    await vi.waitFor(() => expect(stored.value).toBeNull());
  });

  it('a failed read keeps what is remembered', async () => {
    stored.value = '+917926000000';
    get.mockRejectedValue(new Error('offline'));
    const m = await real();
    m.loadContactPhone();
    await new Promise((r) => setTimeout(r, 20));
    expect(stored.value).toBe('+917926000000');
  });
});
