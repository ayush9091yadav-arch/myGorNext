import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { TokenWarmer } from '@mygronext/shared';
import { getTurnstileToken } from './turnstile';

export interface WarmTurnstile {
  /** The token for one request: the ready one, or the next check's (waits as before). */
  take(): Promise<string>;
  /** True when a token is ready, so the tap will not wait. */
  ready(): boolean;
  /** Drop the check in progress and start a new one (the Retry link). */
  retry(): void;
  /** True while Cloudflare shows a challenge the person must answer (after a tap). */
  challenge: boolean;
}

/**
 * Warms the security check when a step appears (token-warmer.ts): the widget runs in `slot`
 * in the background, so "Get code" usually finds a token ready. Stopped when the step closes.
 */
export function useWarmTurnstile(slot: RefObject<HTMLElement | null>): WarmTurnstile {
  const warmer = useRef<TokenWarmer | null>(null);
  const [challenge, setChallenge] = useState(false);
  const make = useCallback(
    () =>
      new TokenWarmer({
        run: (ctx) =>
          getTurnstileToken(slot.current ?? document.body, {
            wanted: ctx.wanted,
            onCancel: ctx.onCancel,
            onInteractive: () => setChallenge(true),
            onInteractiveDone: () => setChallenge(false),
          }).finally(() => setChallenge(false)),
      }),
    [slot],
  );
  useEffect(() => {
    const w = make();
    warmer.current = w;
    w.warm();
    return () => {
      w.stop();
      if (warmer.current === w) warmer.current = null;
    };
  }, [make]);
  const get = useCallback(() => (warmer.current ??= make()), [make]);
  return {
    take: useCallback(() => get().take(), [get]),
    ready: useCallback(() => get().ready, [get]),
    retry: useCallback(() => get().retry(), [get]),
    challenge,
  };
}
