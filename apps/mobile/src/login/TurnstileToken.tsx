import { useCallback, useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react';
import { BackHandler, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';
import { TokenWarmer, type WarmRun } from '@mygronext/shared';
import { isDev, PORTAL_ORIGIN } from '../api/client';
import { fontFamily, ink } from '../theme';
import {
  allowTurnstileLoad,
  TURNSTILE_ORIGIN_WHITELIST,
  parseBridgeMessage,
  turnstileCancelled,
  turnstilePageUrl,
} from './logic';
import { LinkButton } from './ui';

export interface TurnstileHandle {
  /**
   * One single-use token for the OTP request: the warmed one when ready, else the next check's;
   * rejects when the check does not finish.
   */
  get(): Promise<string>;
  /** Start a check in the background (the step just appeared), so the tap finds a token. */
  warm(): void;
  /** True when a token is ready (the tap will not wait). */
  ready(): boolean;
  /** Drop the check in progress and start a new one (the Retry link). */
  retry(): void;
}

/** The page gives up after 30 s and posts turnstile-error; this is the app's own backstop. */
const noop = (): void => undefined;

const APP_TIMEOUT_MS = 35_000;

interface Pending {
  resolve: (t: string) => void;
  reject: (e: Error) => void;
  timer: ReturnType<typeof setTimeout>;
  /** A tap waits for this check (false for a background warm-up). */
  wanted: () => boolean;
}

/**
 * Cloudflare Turnstile for the app (security design §2). `turnstile.html` on the portal runs
 * the check in a WebView that is hidden and zero-size while Cloudflare decides on its own. If
 * Cloudflare needs the partner (`turnstile-interactive`), the same WebView becomes visible in
 * a sheet, and hides again when that is over. Every other screen is native. In development the
 * API runs Turnstile in fake mode, so `get()` answers `fake-pass` without a WebView.
 *
 * The WebView does not remount when it turns visible (it changes style, not place). It does
 * remount when the screen leaves the number step, since LoginScreen renders it in two trees;
 * no check is pending across that change except Back during a resend, which is rejected
 * quietly (final review code M8).
 *
 * Warm-up (07-12-2026): the steps call `warm()` when they appear, so a check runs in the
 * background (token-warmer.ts in shared) and "Get code" usually finds a token ready. Each check
 * is still one load of turnstile.html giving one token, exactly as the page has always worked.
 * A background check that needs interaction is dropped at once: the sheet never pops up before
 * the tap; the tap starts a new check, which shows the sheet as before.
 */
export function TurnstileToken({ ref }: { ref: Ref<TurnstileHandle> }) {
  const insets = useSafeAreaInsets();
  const [run, setRun] = useState(0);
  const [interactive, setInteractive] = useState(false);
  const pending = useRef<Pending | null>(null);

  const finish = useCallback((result: { token: string } | { error: Error }) => {
    const p = pending.current;
    pending.current = null;
    setRun(0);
    setInteractive(false);
    if (!p) return;
    clearTimeout(p.timer);
    if ('token' in result) p.resolve(result.token);
    else p.reject(result.error);
  }, []);

  const seq = useRef(0);
  /** One check: one load of turnstile.html, answered by one bridge message. */
  const runOnce = useCallback(
    (ctx: WarmRun) =>
      new Promise<string>((resolve, reject) => {
        // Only one check runs at a time; the warmer drops the old one first (Retry).
        if (pending.current) finish({ error: new Error('turnstile') });
        const timer = setTimeout(
          () => finish({ error: new Error('turnstile timeout') }),
          APP_TIMEOUT_MS,
        );
        const me: Pending = { resolve, reject, timer, wanted: ctx.wanted };
        pending.current = me;
        ctx.onCancel(() => {
          if (pending.current === me) finish({ error: new Error('turnstile') });
        });
        // A new key every time: the WebView reloads the page for every token.
        seq.current += 1;
        setRun(seq.current);
      }),
    [finish],
  );
  const warmer = useRef<TokenWarmer | null>(null);
  const getWarmer = useCallback(
    () => (warmer.current ??= new TokenWarmer({ run: runOnce })),
    [runOnce],
  );
  useEffect(
    () => () => {
      warmer.current?.stop();
      warmer.current = null;
    },
    [],
  );

  useImperativeHandle(
    ref,
    () => ({
      get: () => (isDev() ? Promise.resolve('fake-pass') : getWarmer().take()),
      warm: () => {
        if (!isDev()) getWarmer().warm();
      },
      ready: () => isDev() || getWarmer().ready,
      retry: () => {
        if (!isDev()) getWarmer().retry();
      },
    }),
    [getWarmer],
  );

  useEffect(() => () => finish({ error: new Error('turnstile') }), [finish]);

  // Task 14 Minor 2: the partner may close the sheet (Cancel, or Android back while it shows).
  const cancel = useCallback(() => finish({ error: turnstileCancelled() }), [finish]);
  useEffect(() => {
    if (!interactive) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      cancel();
      return true;
    });
    return () => sub.remove();
  }, [interactive, cancel]);

  const onMessage = (e: WebViewMessageEvent) => {
    // Only the portal's own page may answer.
    if (!allowTurnstileLoad(e.nativeEvent.url, true, PORTAL_ORIGIN)) return;
    const m = parseBridgeMessage(e.nativeEvent.data);
    if (!m) return;
    if (m.kind === 'token') finish({ token: m.token });
    else if (m.kind === 'error') finish({ error: new Error('turnstile') });
    else if (m.kind === 'interactive' && pending.current && !pending.current.wanted())
      // A background check that needs the partner: drop it; the tap starts a visible one.
      finish({ error: new Error('turnstile') });
    else setInteractive(m.kind === 'interactive');
  };

  if (run === 0) return null;
  return (
    <View
      style={interactive ? [s.backdrop, { paddingBottom: insets.bottom + 16 }] : s.hidden}
      pointerEvents={interactive ? 'auto' : 'none'}
      accessibilityViewIsModal={interactive}
      importantForAccessibility={interactive ? 'yes' : 'no-hide-descendants'}
    >
      {interactive && (
        <View style={s.head}>
          <Text accessibilityRole="header" style={s.title}>
            Security check
          </Text>
          <Text style={s.lede}>Complete the check to get your code.</Text>
        </View>
      )}
      <View style={interactive ? s.sheetWeb : s.hiddenWeb}>
        <WebView
          key={run}
          source={{ uri: turnstilePageUrl(PORTAL_ORIGIN) }}
          // Not the portal origin: see TURNSTILE_ORIGIN_WHITELIST. The real gate is below.
          originWhitelist={TURNSTILE_ORIGIN_WHITELIST}
          onShouldStartLoadWithRequest={(r) =>
            allowTurnstileLoad(r.url, r.isTopFrame !== false, PORTAL_ORIGIN)
          }
          onMessage={onMessage}
          onError={() => finish({ error: new Error('turnstile') })}
          onHttpError={() => finish({ error: new Error('turnstile') })}
          javaScriptEnabled
          incognito
          setSupportMultipleWindows={false}
          // target=_blank / window.open: never a new window, never the system browser.
          onOpenWindow={noop}
          allowsLinkPreview={false}
          style={s.web}
        />
      </View>
      {interactive && (
        <View style={s.foot}>
          <LinkButton label="Cancel" onPress={cancel} />
        </View>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  hidden: { position: 'absolute', width: 0, height: 0, overflow: 'hidden', opacity: 0 },
  hiddenWeb: { width: 1, height: 1 },
  backdrop: {
    ...StyleSheet.absoluteFill,
    justifyContent: 'flex-end',
    backgroundColor: 'rgba(0,0,0,0.45)',
  },
  head: {
    backgroundColor: ink.white,
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    paddingHorizontal: 20,
    paddingTop: 20,
  },
  title: { fontFamily: fontFamily.semibold, fontSize: 20, color: ink.ink },
  lede: { fontFamily: fontFamily.regular, fontSize: 15, color: ink.ink2, marginTop: 4 },
  // No side padding: the widget is 300 pt wide (a 320 pt phone has only 296 pt left with 12 each side).
  sheetWeb: { height: 260, backgroundColor: ink.white },
  web: { flex: 1, backgroundColor: 'transparent' },
  foot: { backgroundColor: ink.white, alignItems: 'center', paddingTop: 4 },
});
