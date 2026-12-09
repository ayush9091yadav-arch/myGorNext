import { useEffect } from 'react';
import { SIGNED_IN_HOLD_MS, type FirmChoice } from '@mygronext/shared';
import { TickIcon } from './icons';

/**
 * How long the drawn tick shows before the app opens: 0.7 s (it was 1.5 s, sign-in speed
 * 09-12-2026). `/me` and the signed-in app's script are already on their way by then.
 */
export const DONE_HOLD_MS = SIGNED_IN_HOLD_MS;

export function DoneStep({ firm, onOpen }: { firm: FirmChoice; onOpen(): void }) {
  useEffect(() => {
    const id = window.setTimeout(onOpen, DONE_HOLD_MS);
    return () => window.clearTimeout(id);
  }, [onOpen]);
  return (
    <section className="step step-done" aria-labelledby="t-done">
      <div className="state-ic" aria-hidden="true">
        <TickIcon />
      </div>
      <h1 id="t-done" className="title" tabIndex={-1}>
        You are signed in
      </h1>
      <p className="lede" role="status">
        Opening myGroNext for <b>{firm.name}</b>.
      </p>
    </section>
  );
}
