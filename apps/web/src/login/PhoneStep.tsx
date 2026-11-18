import { useRef, useState, type FormEvent } from 'react';
import { formatMobileDisplay, normaliseMobile, OtpRequestResponse } from '@mygronext/shared';
import { ApiError, apiPost } from '../api/client';
import { hintFor } from './messages';
import { getTurnstileToken } from './turnstile';
import { AlertIcon } from './icons';

interface Props {
  initialMobile: string;
  /** A hint carried back from a later step (e.g. the sign-in timed out). */
  initialHint?: string;
  onSent(mobile: string): void;
}

function check(d: string): string {
  if (d.length === 0) return 'Enter your 10-digit mobile number.';
  if (!/^[6-9]/.test(d)) return 'Indian mobile numbers start with 6, 7, 8 or 9.';
  if (d.length < 10) return 'Enter all 10 digits of your mobile number.';
  return '';
}

/** The number. The button is always enabled; the number is checked on tap (design change 1). */
export function PhoneStep({ initialMobile, initialHint, onSent }: Props) {
  const [digits, setDigits] = useState(initialMobile);
  const [invalid, setInvalid] = useState('');
  const [hint, setHint] = useState(initialHint ?? '');
  const [offline, setOffline] = useState(false);
  const [busy, setBusy] = useState(false);
  const [ts, setTs] = useState<'idle' | 'run' | 'done'>('idle');
  const busyRef = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  const slot = useRef<HTMLDivElement>(null);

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
    setTs('run');
    try {
      const turnstileToken = await getTurnstileToken(slot.current ?? document.body);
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
      else setHint(hintFor(err));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const message = invalid || hint;
  return (
    <section className="step step-phone" aria-labelledby="t-phone">
      <h1 id="t-phone" className="title" tabIndex={-1}>
        Welcome, partner
      </h1>
      <p className="lede">Sign in with your registered mobile number.</p>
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
            aria-invalid={invalid ? 'true' : 'false'}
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
              <span>{ts === 'run' ? 'Security check' : 'Security check passed'}</span>
            </>
          )}
        </p>
      </form>
    </section>
  );
}
