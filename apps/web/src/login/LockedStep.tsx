import { useEffect, useState } from 'react';
import {
  CALL_GRONEXT_LABEL,
  LOGIN_WAIT_COPY,
  LOGIN_WAIT_TITLE,
  type LoginWait,
  retryCountdown,
  secondsLeft,
} from '@mygronext/shared';
import { CallIcon, LockIcon } from './icons';
import { useCallHref } from '../contact';

interface Props {
  wait: LoginWait;
  /** When the wait ends (ms), fixed when the answer arrived; null without a retry time. */
  until: number | null;
  onOther(): void;
  /** Back to the number, once the wait is over. */
  onRetry(): void;
}

/**
 * Ruling 391: the wait screen for a locked number (`login_locked`, Ruling 57: 15 min, 1 h or
 * 4 h), a number over its code limits, or a paused sign-in. The exact time left counts down
 * live; GroNext can be called (Sales Connect can unlock a number at once); another number can
 * be used meanwhile.
 */
export function LockedStep({ wait, until, onOther, onRetry }: Props) {
  const callHref = useCallHref();
  const [now, setNow] = useState(() => Date.now());
  const left = secondsLeft(until, now);
  const over = left === 0;
  useEffect(() => {
    if (until === null || over) return;
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [until, over]);

  return (
    <section className="step step-locked" aria-labelledby="t-locked">
      <div className="state-ic lock" aria-hidden="true">
        <LockIcon />
      </div>
      <h1 id="t-locked" className="title" tabIndex={-1}>
        {LOGIN_WAIT_TITLE[wait.kind]}
      </h1>
      <p className="lede">{LOGIN_WAIT_COPY[wait.kind]}</p>
      {/* A minute-by-minute update is enough for screen readers: aria-live is polite and the
          text changes only when the shown number does. */}
      <p className="countdown" aria-live="polite">
        {retryCountdown(left)}
      </p>
      {callHref && (
        <a className="btn act wide" href={callHref}>
          <CallIcon />
          {CALL_GRONEXT_LABEL}
        </a>
      )}
      <div className="meta">
        {over ? (
          <button type="button" className="link" onClick={onRetry}>
            Try again
          </button>
        ) : (
          <button type="button" className="link" onClick={onOther}>
            Use another number
          </button>
        )}
      </div>
    </section>
  );
}
