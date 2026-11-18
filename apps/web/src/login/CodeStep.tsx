import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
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
import { callUrl } from './contact';
import { AlertIcon, CallIcon, PasteIcon, ShieldIcon } from './icons';
import { hintFor } from './messages';
import { getTurnstileToken } from './turnstile';

interface Props {
  mobile: string;
  onBack(hint?: string): void;
  onStep(step: LoginStep): void;
  /** `login_locked` from a verify or a resend (Ruling 57). */
  onLocked(): void;
}

type Msg = { text: string; kind: '' | 'bad' | 'good' };
const NONE: Msg = { text: '', kind: '' };
/** The pause after the 8th digit before the code goes (design: 160 ms). */
const AUTO_SUBMIT_MS = 160;
const SHAKE_MS = 400;

const coarsePointer = () =>
  typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;

/**
 * The 8-digit code: ONE input (one-time-code autofill, paste, screen readers) drawn as 4 + 4
 * cells. The 8th digit submits; paste anywhere fills it; one resend timer; a wrong code shakes,
 * says how many tries are left, clears and refocuses.
 */
export function CodeStep({ mobile, onBack, onStep, onLocked }: Props) {
  const [code, setCode] = useState('');
  const [mode, setMode] = useState<'code' | 'new'>('code');
  const [msg, setMsg] = useState<Msg>(NONE);
  const [busy, setBusy] = useState(false);
  const [shake, setShake] = useState(false);
  const [resendLeft, setResendLeft] = useState(OTP_RESEND_SECONDS);
  const [validLeft, setValidLeft] = useState(OTP_TTL_SECONDS);
  const [offer, setOffer] = useState('');
  const busyRef = useRef(false);
  const sentFor = useRef('');
  const input = useRef<HTMLInputElement>(null);
  const slot = useRef<HTMLDivElement>(null);
  const codeRef = useRef('');
  codeRef.current = code;

  // One timer on screen: "Resend in 0:59" turns into "Resend code". Expiry is only shown when
  // it happens (design change 9).
  useEffect(() => {
    const id = window.setInterval(() => {
      setResendLeft((s) => Math.max(0, s - 1));
      setValidLeft((s) => Math.max(0, s - 1));
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  const needNew = useCallback((text: string) => {
    setMode('new');
    setCode('');
    setMsg({ text, kind: 'bad' });
  }, []);

  useEffect(() => {
    if (validLeft === 0 && mode === 'code' && !busyRef.current)
      needNew('This code has expired. Send a new code to continue.');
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
        if (e?.code === 'otp_wrong') {
          const left = e.details?.triesLeft ?? 0;
          if (left <= 0) needNew(wrongCodeMessage(0));
          else {
            setMsg({ text: wrongCodeMessage(left), kind: 'bad' });
            setCode('');
            setShake(true);
            window.setTimeout(() => setShake(false), SHAKE_MS);
            input.current?.focus({ preventScroll: true });
          }
        } else if (e?.code === 'otp_expired') {
          needNew('This code has expired. Send a new code to continue.');
        } else if (e?.code === 'login_ticket_missing') {
          onBack(hintFor(e));
        } else if (e?.code === 'login_locked') {
          onLocked();
        } else {
          setMsg({ text: hintFor(err), kind: 'bad' });
          setCode('');
        }
      } finally {
        busyRef.current = false;
        setBusy(false);
      }
    },
    [mobile, needNew, onBack, onStep, onLocked],
  );

  // The 8th digit submits, once per code.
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

  // Back from the chat app on a phone: offer the code when the clipboard holds exactly 8 digits.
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
      const turnstileToken = await getTurnstileToken(slot.current ?? document.body);
      await apiPost(
        '/auth/otp/request',
        { mobile, turnstileToken, client: 'web' },
        OtpRequestResponse,
      );
      setMode('code');
      setCode('');
      setOffer('');
      setResendLeft(OTP_RESEND_SECONDS);
      setValidLeft(OTP_TTL_SECONDS);
      setMsg({ text: 'New code sent.', kind: 'good' });
      input.current?.focus({ preventScroll: true });
    } catch (err) {
      if (err instanceof ApiError && err.code === 'login_locked') onLocked();
      else setMsg({ text: hintFor(err), kind: 'bad' });
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (mode === 'new') void resend();
    else void verify(code);
  };

  const cur = Math.min(code.length, OTP_LENGTH - 1);
  const off = mode === 'new';
  return (
    <section className="step step-code" aria-labelledby="t-code">
      <h1 id="t-code" className="title" tabIndex={-1}>
        Enter the <span className="nw">8-digit</span> code
      </h1>
      <p className="lede sent">
        Sent on WhatsApp to <b>{maskMobileForCode(mobile)}</b>.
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
            aria-describedby="code-msg trust"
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
        <p className={`msg ${msg.kind}`} id="code-msg" aria-live="polite">
          {msg.text}
        </p>
        <p className="trust" id="trust">
          <ShieldIcon />
          <span>{NEVER_ASK_COPY}</span>
        </p>
        {offer && !off ? (
          // The code is in the clipboard: "Paste 1234 5678" takes the Sign in button's place
          // (same size, so nothing moves).
          <button
            type="button"
            className="btn primary chip"
            aria-label={`Paste code ${offer.split('').join(' ')}`}
            onClick={() => fill(offer)}
          >
            <span className="btn-label">
              <PasteIcon />
              Paste <span className="nw">{`${offer.slice(0, 4)} ${offer.slice(4)}`}</span>
            </span>
          </button>
        ) : (
          <button
            className={`btn primary${busy ? ' busy' : ''}`}
            type="submit"
            disabled={!off && (code.length < OTP_LENGTH || busy)}
            aria-busy={busy ? 'true' : undefined}
          >
            <span className="btn-label">{off ? 'Send a new code' : 'Sign in'}</span>
            <span className="spin" aria-hidden="true" />
          </button>
        )}
        <div className="ts-slot" ref={slot} />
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
        {!off && resendLeft === 0 && (
          <>
            <div className="alert" data-kind="help" role="note">
              <AlertIcon />
              <div>
                <strong>No code yet?</strong>
                <span>
                  This number may not be registered with GroNext. Call our sales team to get access.
                </span>
              </div>
            </div>
            <a className="btn act" href={callUrl()}>
              <CallIcon />
              Call sales team
            </a>
          </>
        )}
      </form>
    </section>
  );
}
