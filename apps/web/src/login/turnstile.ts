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
      /** 'flexible' fills the line (from 300 px); 'compact' is the 150 px box for narrower lines. */
      size: 'flexible' | 'compact';
      /** Always light: the page has no dark mode (color-scheme: light). */
      theme: 'light';
      callback: (token: string) => void;
      'error-callback': () => void;
      'expired-callback': () => void;
      'before-interactive-callback'?: () => void;
      'after-interactive-callback'?: () => void;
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

/** How long a check may take, interaction included, before the page stops waiting. */
export const TURNSTILE_TIMEOUT_MS = 30_000;

/**
 * One fresh token. The widget renders inside `slot` (the form's security-check line), so when
 * Cloudflare asks for interaction the partner sees it where they are looking. After
 * TURNSTILE_TIMEOUT_MS it rejects (the step shows its security-check hint) and the widget goes.
 */
export interface TurnstileHooks {
  /** Cloudflare needs the partner (a visible challenge); the app shows its token page. */
  onInteractive?: () => void;
  onInteractiveDone?: () => void;
  /**
   * Background check (the warm-up, token-warmer.ts): false while nobody has tapped yet. If
   * Cloudflare then asks for interaction the check is dropped, so a challenge never pops up
   * before the tap and is never cut short by the 30 s limit; the tap starts a visible check.
   */
  wanted?: () => boolean;
  /** The warmer dropped this check (Retry, or the step closed): remove the widget now. */
  onCancel?: (fn: () => void) => void;
}

/** 'flexible' (fills the line, 300 px or more) or 'compact' (150 px) for a measured line width. */
export function widthFor(px: number): 'flexible' | 'compact' {
  return px >= 2 && px < 300 ? 'compact' : 'flexible';
}

export async function getTurnstileToken(
  slot: HTMLElement,
  hooks: TurnstileHooks = {},
): Promise<string> {
  const key = import.meta.env['VITE_TURNSTILE_SITE_KEY'] as string | undefined;
  if (!key) {
    if (import.meta.env.DEV) return 'fake-pass';
    throw new Error('turnstile site key missing');
  }
  const host = document.createElement('div');
  host.className = 'ts-host';
  slot.appendChild(host);
  let id = '';
  let api: TurnstileApi | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  // Set once the attempt is over (token, error or timeout): a script that arrives later must
  // not render into the removed slot.
  let over = false;
  let abandon: (e: Error) => void = () => undefined;
  const abandoned = new Promise<never>((_, reject) => {
    abandon = reject;
  });
  hooks.onCancel?.(() => abandon(new Error('turnstile cancelled')));
  const cleanup = () => {
    over = true;
    if (timer !== undefined) clearTimeout(timer);
    // Tokens are single use: drop the widget so the next request gets a fresh one.
    if (api && id) api.remove(id);
    host.remove();
  };
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('turnstile timeout')), TURNSTILE_TIMEOUT_MS);
  });
  const token = load().then(
    (ts) =>
      new Promise<string>((resolve, reject) => {
        if (over) {
          reject(new Error('turnstile timeout'));
          return;
        }
        api = ts;
        id = ts.render(host, {
          sitekey: key,
          action: 'otp_request',
          appearance: 'interaction-only',
          // Fits the form: flexible from 300 px, the compact box on a narrower line (a 300 px
          // iframe would be clipped there). The app's hidden token page is 1 px wide until a
          // challenge shows it in the sheet: that is measured as full width, not as narrow.
          // Always the light theme, like the page.
          size: widthFor(host.clientWidth),
          theme: 'light',
          callback: resolve,
          'error-callback': () => reject(new Error('turnstile')),
          'expired-callback': () => reject(new Error('turnstile')),
          'before-interactive-callback': () => {
            if (hooks.wanted && !hooks.wanted()) {
              reject(new Error('turnstile needs interaction'));
              return;
            }
            hooks.onInteractive?.();
          },
          'after-interactive-callback': () => hooks.onInteractiveDone?.(),
        });
      }),
  );
  token.catch(() => undefined); // a late failure after the timeout is not news
  abandoned.catch(() => undefined);
  try {
    return await Promise.race([token, timeout, abandoned]);
  } finally {
    cleanup();
  }
}
