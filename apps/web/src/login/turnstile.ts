/**
 * Cloudflare Turnstile for the OTP request (security design §2): one fresh, single-use token per
 * request, action `otp_request`. The site key comes from VITE_TURNSTILE_SITE_KEY; a production
 * build without it fails (vite.config.ts). In development with no key the API runs Turnstile in
 * fake mode, so the page sends `fake-pass`.
 */

interface TurnstileApi {
  render(
    el: HTMLElement,
    opts: {
      sitekey: string;
      action: string;
      appearance: 'interaction-only';
      callback: (token: string) => void;
      'error-callback': () => void;
      'expired-callback': () => void;
    },
  ): string;
  remove(id: string): void;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

const SCRIPT = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
let loading: Promise<TurnstileApi> | null = null;

function load(): Promise<TurnstileApi> {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  loading ??= new Promise<TurnstileApi>((resolve, reject) => {
    const s = document.createElement('script');
    s.src = SCRIPT;
    s.async = true;
    s.onload = () =>
      window.turnstile ? resolve(window.turnstile) : reject(new Error('turnstile'));
    s.onerror = () => {
      loading = null;
      reject(new Error('turnstile'));
    };
    document.head.appendChild(s);
  });
  return loading;
}

export async function getTurnstileToken(): Promise<string> {
  const key = import.meta.env['VITE_TURNSTILE_SITE_KEY'] as string | undefined;
  if (!key) {
    if (import.meta.env.DEV) return 'fake-pass';
    throw new Error('turnstile site key missing');
  }
  const ts = await load();
  const host = document.createElement('div');
  host.className = 'ts-host';
  document.body.appendChild(host);
  return new Promise<string>((resolve, reject) => {
    let id = '';
    const done = (fn: () => void) => {
      fn();
      // Tokens are single use: drop the widget so the next request gets a fresh one.
      queueMicrotask(() => {
        if (id) ts.remove(id);
        host.remove();
      });
    };
    id = ts.render(host, {
      sitekey: key,
      action: 'otp_request',
      appearance: 'interaction-only',
      callback: (token) => done(() => resolve(token)),
      'error-callback': () => done(() => reject(new Error('turnstile'))),
      'expired-callback': () => done(() => reject(new Error('turnstile'))),
    });
  });
}
