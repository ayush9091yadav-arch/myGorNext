import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  type LoginWait,
  codeDigitsFromPaste,
  formatResendTimer,
  LoginStep,
  maskMobileForCode,
  NEVER_ASK_COPY,
  OTP_LENGTH,
  OTP_RESEND_SECONDS,
  OTP_TTL_SECONDS,
  OtpRequestResponse,
  wrongCodeMessage,
} from '@mygronext/shared';
import { ApiError, apiPost } from '../api/client';
import { AlertIcon, CallIcon, PasteIcon, ShieldIcon } from './icons';
import { SecurityCheck } from './SecurityCheck';
import { hintFor, waitFor } from './messages';
import { useWarmTurnstile } from './useWarmTurnstile';
import { useCallHref } from '../contact';

interface Props {
  mobile: string;
  onBack(hint?: string): void;
  onStep(step: LoginStep): void;
  /** A wait screen from a verify or a resend: locked, limited or paused (Rulings 57, 391). */
  onLocked(wait: LoginWait): void;
}

/** `n` makes a new node per message, so the same text twice is spoken twice (design M4). */
type Msg = { text: string; kind: '' | 'bad' | 'good'; n?: number };
const NONE: Msg = { text: '', kind: '' };
let msgN = 0;
const say = (text: string, kind: Msg['kind']): Msg => ({ text, kind, n: ++msgN });
const EXPIRED = 'This code has expired. Send a new code to continue.';
/** Spoken once when the resend timer ends (design I5). */
const NO_CODE_YET = 'No code yet? You can resend the code or contact GroNext team.';
const secondsLeft = (total: number, since: number, now: number) =>
  Math.max(0, total - Math.floor((now - since) / 1000));
/** `0:23`. */
const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
/** The pause after the 6th digit before the code goes (design: 160 ms). */
const AUTO_SUBMIT_MS = 160;
const SHAKE_MS = 400;

const coarsePointer = () =>
  typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;

/**
 * The 6-digit code: ONE input (one-time-code autofill, paste, screen readers) drawn as 3 + 3
 * cells. The 6th digit submits; paste anywhere fills it; one resend timer; a wrong code shakes,
 * says how many tries are left, clears and refocuses.
 */
export function CodeStep({ mobile, onBack, onStep, onLocked }: Props) {
  const callHref = useCallHref();
  const [code, setCode] = useState('');
  const [mode, setMode] = useState<'code' | 'new'>('code');
  const [msg, setMsg] = useState<Msg>(NONE);
  const [busy, setBusy] = useState(false);
  const [shake, setShake] = useState(false);
  // Code M1: counted from when the code was sent, by the clock, so a phone that paused this
  // tab's timers (the partner was in WhatsApp) shows the right time on return.
  const sentAt = useRef(Date.now());
  const [now, setNow] = useState(() => Date.now());
  const resendLeft = secondsLeft(OTP_RESEND_SECONDS, sentAt.current, now);
  const validLeft = secondsLeft(OTP_TTL_SECONDS, sentAt.current, now);
  const [offer, setOffer] = useState('');
  const busyRef = useRef(false);
  const sentFor = useRef('');
  const input = useRef<HTMLInputElement>(null);
  const slot = useRef<HTMLDivElement>(null);
  // Warmed for "Resend code": a token is usually ready by the time the timer ends.
  const turnstile = useWarmTurnstile(slot);
  const codeRef = useRef('');
  codeRef.current = code;

  // One timer on screen: "Resend in 0:59" turns into "Resend code". Expiry is only shown when
  // it happens (design change 9).
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const id = window.setInterval(tick, 1000);
    document.addEventListener('visibilitychange', tick);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', tick);
    };
  }, []);

  const needNew = useCallback((text: string) => {
    setMode('new');
    setCode('');
    setMsg(say(text, 'bad'));
  }, []);

  useEffect(() => {
    if (validLeft === 0 && mode === 'code' && !busyRef.current) needNew(EXPIRED);
  }, [validLeft, mode, needNew]);

  useEffect(() => {
    input.current?.focus({ preventScroll: true });
  }, []);

  const verify = useCallback(
    async (value: string) => {
      if (busyRef.current || value.length !== OTP_LENGTH) return;
      busyRef.current = true;
      setBusy(true);
      try {
        onStep(
          await apiPost('/auth/otp/verify', { mobile, code: value, client: 'web' }, LoginStep),
        );
      } catch (err) {
        const e = err instanceof ApiError ? err : null;
        const wait = waitFor(err);
        if (e?.code === 'otp_wrong') {
          const left = e.details?.triesLeft ?? 0;
          if (left <= 0) needNew(wrongCodeMessage(0));
          else {
            setMsg(say(wrongCodeMessage(left), 'bad'));
            setCode('');
            setShake(true);
            window.setTimeout(() => setShake(false), SHAKE_MS);
            input.current?.focus({ preventScroll: true });
          }
        } else if (e?.code === 'otp_expired') {
          needNew(EXPIRED);
        } else if (wait) {
          onLocked(wait);
        } else {
          setMsg(say(hintFor(err), 'bad'));
          setCode('');
        }
      } finally {
        busyRef.current = false;
        setBusy(false);
      }
    },
    [mobile, needNew, onStep, onLocked],
  );

  // The 6th digit submits, once per code.
  useEffect(() => {
    if (code.length !== OTP_LENGTH || mode !== 'code') {
      if (code.length < OTP_LENGTH) sentFor.current = '';
      return;
    }
    if (sentFor.current === code) return;
    sentFor.current = code;
    const id = window.setTimeout(() => void verify(code), AUTO_SUBMIT_MS);
    return () => window.clearTimeout(id);
  }, [code, mode, verify]);

  const fill = useCallback(
    (text: string) => {
      if (mode !== 'code' || busyRef.current) return;
      const digits = codeDigitsFromPaste(text).join('');
      if (digits.length === 0) return;
      setOffer('');
      setMsg(NONE);
      setCode(digits);
      input.current?.focus({ preventScroll: true });
    },
    [mode],
  );

  // Paste anywhere on the page fills the code.
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if (e.defaultPrevented) return;
      const text = e.clipboardData?.getData('text') ?? '';
      if (codeDigitsFromPaste(text).length === 0) return;
      e.preventDefault();
      fill(text);
    };
    document.addEventListener('paste', onPaste);
    return () => document.removeEventListener('paste', onPaste);
  }, [fill]);

  // Back from the chat app on a phone: offer the code when the clipboard holds exactly OTP_LENGTH digits.
  // Phones only: on a computer the code is on the phone, and reading the clipboard would prompt.
  useEffect(() => {
    if (!coarsePointer()) return;
    const look = () => {
      if (document.hidden || mode !== 'code' || !navigator.clipboard?.readText) return;
      if (codeRef.current.length === OTP_LENGTH) return;
      navigator.clipboard.readText().then(
        (t) => {
          const d = (t || '').replace(/\D/g, '');
          if (d.length === OTP_LENGTH) setOffer(d);
        },
        () => undefined,
      );
    };
    document.addEventListener('visibilitychange', look);
    window.addEventListener('focus', look);
    return () => {
      document.removeEventListener('visibilitychange', look);
      window.removeEventListener('focus', look);
    };
  }, [mode]);

  const resend = async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      const turnstileToken = await turnstile.take();
      await apiPost(
        '/auth/otp/request',
        { mobile, turnstileToken, client: 'web' },
        OtpRequestResponse,
      );
      setMode('code');
      setCode('');
      setOffer('');
      sentAt.current = Date.now();
      setNow(sentAt.current);
      setMsg(say('New code sent.', 'good'));
      input.current?.focus({ preventScroll: true });
    } catch (err) {
      // Code I2: over a code limit, the code already sent still works, so the step stays.
      const wait = waitFor(err);
      if (wait && wait.kind !== 'limited') onLocked(wait);
      else setMsg(say(hintFor(err), 'bad'));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (mode === 'new') {
      if (resendLeft === 0) void resend();
    } else void verify(code);
  };

  const cur = Math.min(code.length, OTP_LENGTH - 1);
  const off = mode === 'new';
  // Code I1: the server allows one code a minute per number; in mode `new` the button waits.
  const wait = off && resendLeft > 0;
  const masked = maskMobileForCode(mobile);
  return (
    <section className="step step-code" aria-labelledby="t-code">
      <h1 id="t-code" className="title" tabIndex={-1}>
        Enter the <span className="nw">{OTP_LENGTH}-digit</span> code
      </h1>
      <p className="lede sent">
        Sent on WhatsApp to{' '}
        <b>
          <span aria-hidden="true">{masked}</span>
          {/* Design M3: "ending in 0", not "bullet bullet bullet bullet". */}
          <span className="sr-only">{`+91 ${mobile.slice(0, 5)}, ending in ${mobile.slice(-1)}`}</span>
        </b>
        .
      </p>
      <button type="button" className="link change" onClick={() => onBack()}>
        Change number
      </button>
      <form noValidate onSubmit={onSubmit}>
        <div
          className={`otp${shake ? ' shake' : ''}${msg.kind === 'bad' ? ' bad' : ''}${off ? ' off' : ''}`}
          onClick={() => input.current?.focus()}
        >
          <input
            ref={input}
            id="code"
            name="code"
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9]*"
            maxLength={OTP_LENGTH}
            spellCheck={false}
            aria-labelledby="t-code"
            aria-describedby="code-count code-msg trust"
            disabled={off}
            value={code}
            onChange={(e) => {
              setCode(e.target.value.replace(/\D/g, '').slice(0, OTP_LENGTH));
              if (msg.kind === 'bad' && mode === 'code') setMsg(NONE);
            }}
            onPaste={(e) => {
              e.preventDefault();
              fill(e.clipboardData.getData('text'));
            }}
          />
          <div className="cells" aria-hidden="true">
            {Array.from({ length: OTP_LENGTH }, (_, i) => (
              <span key={i} className={`c${code[i] ? ' filled' : ''}${i === cur ? ' cur' : ''}`}>
                {code[i] ?? ''}
              </span>
            ))}
          </div>
        </div>
        <p className="sr-only" id="code-count">
          {`${code.length} of ${OTP_LENGTH} digits`}
        </p>
        <p key={msg.n ?? 0} className={`msg ${msg.kind}`} id="code-msg" aria-live="polite">
          {msg.text}
        </p>
        <p className="trust" id="trust">
          <ShieldIcon />
          <span>{NEVER_ASK_COPY}</span>
        </p>
        {offer && !off ? (
          // The code is in the clipboard: "Paste 123 456" takes the Sign in button's place
          // (same size, so nothing moves).
          <button
            type="button"
            className="btn primary chip"
            aria-label={`Paste code ${offer.split('').join(' ')}`}
            onClick={() => fill(offer)}
          >
            <span className="btn-label">
              <PasteIcon />
              Paste{' '}
              <span className="nw">{`${offer.slice(0, OTP_LENGTH / 2)} ${offer.slice(OTP_LENGTH / 2)}`}</span>
            </span>
          </button>
        ) : (
          <button
            className={`btn primary${busy ? ' busy' : ''}`}
            type="submit"
            disabled={wait || (!off && (code.length < OTP_LENGTH || busy))}
            aria-busy={busy ? 'true' : undefined}
          >
            <span className="btn-label">
              {wait
                ? `Send a new code in ${clock(resendLeft)}`
                : off
                  ? 'Send a new code'
                  : 'Sign in'}
            </span>
            <span className="spin" aria-hidden="true" />
          </button>
        )}
        <SecurityCheck
          slot={slot}
          state="idle"
          challenge={turnstile.challenge}
          onRetry={() => turnstile.retry()}
        />
        {!off && (
          <div className="meta">
            <button
              type="button"
              className="link"
              disabled={resendLeft > 0 || busy}
              onClick={() => void resend()}
            >
              {resendLeft > 0 ? formatResendTimer(resendLeft) : 'Resend code'}
            </button>
          </div>
        )}
        <p className="sr-only timer-news" aria-live="polite">
          {!off && resendLeft === 0 ? NO_CODE_YET : ''}
        </p>
        {!off && resendLeft === 0 && (
          <>
            <div className="alert" data-kind="help" role="note">
              <AlertIcon />
              <div>
                <strong>No code yet?</strong>
                <span>
                  This number may not be registered with GroNext. Contact GroNext team to get
                  access.
                </span>
              </div>
            </div>
            {callHref && (
              <a className="btn act" href={callHref}>
                <CallIcon />
                Call GroNext
              </a>
            )}
          </>
        )}
      </form>
    </section>
  );
}
