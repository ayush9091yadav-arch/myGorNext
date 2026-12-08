import type { PushData } from '@mygronext/shared';

/**
 * Where tapped notifications come from (plan 15, Ruling 326; amended 08-12-2026): the live tap
 * event, the tap that started the app, and the phone's "last tapped" answer read again every time
 * the app comes to the front. The last one catches a tap whose live event was lost while the app
 * was asleep or starting (the owner's live case: a tap on another store's order did nothing). The
 * provider hands each tapped response over once, and `setPending` ignores the same notice twice
 * within seconds, so a tap is never opened twice.
 */
export interface TapSource {
  onTap(cb: (d: PushData) => void): () => void;
  initialTap(): Promise<PushData | null>;
}

export function startTapFeed(
  src: TapSource,
  onForeground: (cb: () => void) => () => void,
  setPending: (d: PushData) => void,
): () => void {
  let live = true;
  const poll = () => {
    src.initialTap().then(
      (d) => {
        if (live && d !== null) setPending(d);
      },
      () => undefined,
    );
  };
  poll();
  const offTap = src.onTap(setPending);
  const offFront = onForeground(poll);
  return () => {
    live = false;
    offTap();
    offFront();
  };
}
