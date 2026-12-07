import { type RefObject } from 'react';

export type SecurityState = 'idle' | 'run' | 'done' | 'error';

interface Props {
  /** The element Cloudflare's widget renders into (useWarmTurnstile). */
  slot: RefObject<HTMLDivElement | null>;
  state: SecurityState;
  /** Cloudflare is asking the person to answer a challenge right now. */
  challenge: boolean;
  /** The check has been running a while: offer Retry. */
  slow?: boolean;
  onRetry(): void;
}

/**
 * The human check under the sign-in button (07-12-2026 polish).
 * - Always in the page flow, never overlapping the text under it, and its status line keeps its
 *   height, so "Checking security..." appearing or going moves nothing.
 * - Cloudflare's widget is invisible unless it needs the person; then it shows here, full width
 *   (compact on a narrow line), under a plain sentence that says why it is there.
 * - A failed check says so and offers Try again, in this same place.
 */
export function SecurityCheck({ slot, state, challenge, slow = false, onRetry }: Props) {
  return (
    <div className={`ts-area${challenge ? ' asking' : ''}`} data-state={state}>
      {challenge && (
        <p className="ts-ask" id="ts-ask">
          Please confirm you are human to continue.
        </p>
      )}
      <div className="ts-slot" ref={slot} aria-labelledby={challenge ? 'ts-ask' : undefined} />
      <p className={`ts ${state}`} role="status" aria-live="polite">
        {state === 'run' && (
          <>
            <span className="spin" aria-hidden="true" />
            <span>{challenge ? 'Waiting for the check…' : 'Checking security…'}</span>
            {slow && !challenge && (
              <button type="button" className="link ts-retry" onClick={onRetry}>
                Retry
              </button>
            )}
          </>
        )}
        {state === 'done' && (
          <>
            <span className="spin" aria-hidden="true" />
            <span>Security check passed</span>
          </>
        )}
        {state === 'error' && (
          <>
            <span className="ts-x" aria-hidden="true">
              !
            </span>
            <span>The security check did not finish.</span>
            <button type="button" className="link ts-retry" onClick={onRetry}>
              Try again
            </button>
          </>
        )}
      </p>
    </div>
  );
}
