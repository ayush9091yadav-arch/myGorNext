// @vitest-environment jsdom
import { renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { resetContactPhone, useCallHref, useContactPhone } from '../src/contact';

// Owner 03-12-2026: the web reads GroNext's one number from GET /v1/public/contact once per page
// load; no number (or a failed read) means no call link. (The suite's setup seeds a number for the
// other tests; this file resets it to test the real read.)
const answer = (body: unknown, ok = true) =>
  vi.fn(async (..._args: unknown[]) => ({
    ok,
    status: ok ? 200 : 500,
    headers: new Headers({ 'content-type': 'application/json' }),
    json: async () => body,
    text: async () => JSON.stringify(body),
  }));

afterEach(() => {
  vi.unstubAllGlobals();
  resetContactPhone();
});

describe('the web contact number', () => {
  it('reads the number once and every call link uses it', async () => {
    resetContactPhone();
    const fetchMock = answer({ phone: '+917926000000' });
    vi.stubGlobal('fetch', fetchMock);
    const { result } = renderHook(() => ({ phone: useContactPhone(), href: useCallHref() }));
    expect(result.current).toEqual({ phone: null, href: null });
    await waitFor(() => expect(result.current.href).toBe('tel:+917926000000'));
    expect(result.current.phone).toBe('+917926000000');
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain('/public/contact');
    renderHook(() => useContactPhone());
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('a null answer, a bad answer or a failed read: no link', async () => {
    for (const f of [answer({ phone: null }), answer({ phone: '12345' }), answer({}, false)]) {
      resetContactPhone();
      vi.stubGlobal('fetch', f);
      const { result } = renderHook(() => useCallHref());
      await waitFor(() => expect(f).toHaveBeenCalled());
      await new Promise((r) => setTimeout(r, 10));
      expect(result.current).toBeNull();
    }
  });
});
