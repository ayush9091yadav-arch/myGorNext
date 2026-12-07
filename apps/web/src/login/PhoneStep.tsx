import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  formatMobileDisplay,
  normaliseMobile,
  OtpRequestResponse,
  phoneProblem,
  SECURITY_CHECK_RETRY_AFTER_MS,
} from '@mygronext/shared';
import { ApiError, apiPost } from '../api/client';
import { type LoginWait } from '@mygronext/shared';
import { hintFor, waitFor } from './messages';
import { useWarmTurnstile } from './useWarmTurnstile';
import { AlertIcon } from './icons';

interface Props {
  initialMobile: string;
  /** A hint carried back from a later step (e.g. the sign-in timed out). */
  initialHint?: string;
  onSent(mobile: string): void;
  /** A wait screen: locked, over its limits or paused (Rulings 57, 391). */
  /** `mobile` is the number typed, kept for "Try again". */
  onLocked(wait: LoginWait, mobile: string): void;
}

const check = phoneProblem;

/**
 * The number. Ruling 433 (review point 68, amends design change 1): the button stays grey until
 * ten digits are typed (a pasted +91 or 0 is trimmed first); the number is then checked on tap.
 */
export function PhoneStep({ initialMobile, initialHint, onSent, onLocked }: Props) {
  const [digits, setDigits] = useState(initialMobile);
  const [invalid, setInvalid] = useState('');
  const [hint, setHint] = useState(initialHint ?? '');
  const [offline, setOffline] = useState(false);
  const [busy, setBusy] = useState(false);
  const [ts, setTs] = useState<'idle' | 'run' | 'done'>('idle');
  const busyRef = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  const slot = useRef<HTMLDivElement>(null);
  // The check starts when this step appears, so the tap usually finds a token ready.
  const turnstile = useWarmTurnstile(slot);
  const [slow, setSlow] = useState(false);
  const [waitN, setWaitN] = useState(0);
  useEffect(() => {
    if (ts !== 'run') {
      setSlow(false);
      return;
    }
    const id = setTimeout(() => setSlow(true), SECURITY_CHECK_RETRY_AFTER_MS);
    return () => clearTimeout(id);
  }, [ts, waitN]);
  const retryCheck = () => {
    setSlow(false);
    turnstile.retry();
    // The wait starts again: Retry comes back after another 10 s.
    setWaitN((n) => n + 1);
  };

  const onChange = (raw: string) => {
    setDigits(normaliseMobile(raw));
    setInvalid('');
    setHint('');
    setOffline(false);
  };

  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    if (busyRef.current) return;
    const problem = check(digits);
    if (problem) {
      setInvalid(problem);
      input.current?.focus();
      return;
    }
    busyRef.current = true;
    setBusy(true);
    setHint('');
    setOffline(false);
    setTs(turnstile.ready() ? 'done' : 'run');
    try {
      const turnstileToken = await turnstile.take();
      setTs('done');
      await apiPost(
        '/auth/otp/request',
        { mobile: digits, turnstileToken, client: 'web' },
        OtpRequestResponse,
      );
      onSent(digits);
    } catch (err) {
      setTs('idle');
      if (err instanceof ApiError && err.code === 'network') setOffline(true);
      else {
        const wait = waitFor(err);
        if (wait) onLocked(wait, digits);
        else setHint(hintFor(err));
      }
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const message = invalid || hint;
  return (
    <section className="step step-phone" aria-labelledby="t-phone">
      <h1 id="t-phone" className="title" tabIndex={-1}>
        Sign in
      </h1>
      <p className="lede">Enter your registered mobile number.</p>
      <form className="phone-form" noValidate onSubmit={(e) => void submit(e)}>
        <label className="label" htmlFor="phone">
          Mobile number
        </label>
        <div className={`field${message ? ' bad' : ''}`}>
          <span className="cc" aria-hidden="true">
            <svg className="flag" viewBox="0 0 24 16" width="24" height="16">
              <rect width="24" height="16" rx="2" fill="#fff" />
              <path d="M0 2a2 2 0 0 1 2-2h20a2 2 0 0 1 2 2v3.4H0z" fill="#F7931E" />
              <path d="M0 10.6h24V14a2 2 0 0 1-2 2H2a2 2 0 0 1-2-2z" fill="#128807" />
              <circle cx="12" cy="8" r="1.9" fill="none" stroke="#1A3A8A" strokeWidth=".8" />
            </svg>
            <span>+91</span>
          </span>
          <input
            ref={input}
            id="phone"
            name="phone"
            type="tel"
            inputMode="numeric"
            autoComplete="tel-national"
            placeholder="10-digit mobile number"
            maxLength={16}
            value={formatMobileDisplay(digits)}
            aria-invalid={message ? 'true' : 'false'}
            aria-describedby="phone-msg"
            onChange={(e) => onChange(e.target.value)}
          />
        </div>
        <p className={`msg${message ? ' bad' : ''}`} id="phone-msg" role="status">
          {message}
        </p>
        {offline && (
          <div className="alert" data-kind="network" role="alert">
            <AlertIcon />
            <div>
              <strong>No internet connection</strong>
              <span>Nothing was sent. Check your connection and try again.</span>
            </div>
          </div>
        )}
        <button
          className={`btn primary${busy ? ' busy' : ''}`}
          type="submit"
          disabled={digits.length !== 10}
          aria-busy={busy ? 'true' : undefined}
        >
          <span className="btn-label">{offline ? 'Try again' : 'Get code'}</span>
          <span className="spin" aria-hidden="true" />
        </button>
        {/* Cloudflare shows a challenge here only when it needs the partner (interaction-only). */}
        <div className="ts-slot" ref={slot} />
        <p className={`ts ${ts}`} aria-live="polite">
          {ts !== 'idle' && (
            <>
              <span className="spin" aria-hidden="true" />
              <span>{ts === 'run' ? 'Checking security…' : 'Security check passed'}</span>
              {ts === 'run' && slow && (
                <button type="button" className="link ts-retry" onClick={retryCheck}>
                  Retry
                </button>
              )}
            </>
          )}
        </p>
      </form>
    </section>
  );
}
