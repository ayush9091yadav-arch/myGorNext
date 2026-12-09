import { useCallback, useEffect, useRef, useState } from 'react';
import {
  type FirmChoice,
  LoginStep,
  type LoginWait,
  PRIVACY_NOTICE,
  type PrivacyNotice,
  waitUntil,
} from '@mygronext/shared';
import { ApiError, apiPost } from '../api/client';
import logo from '../assets/brand/mygronext-lockup-light.svg';
import { CodeStep } from './CodeStep';
import { DoneStep } from './DoneStep';
import { FirmStep } from './FirmStep';
import { BackIcon } from './icons';
import { LockedStep } from './LockedStep';
import { hintFor } from './messages';
import { PhoneStep } from './PhoneStep';
import { PrivacyStep } from './PrivacyStep';
import { ShowcaseMore, ShowcaseTop } from './Showcase';
import './login.css';
import { useCallHref } from '../contact';

export interface LoginDone {
  firm: FirmChoice;
}

type State =
  | { step: 'phone'; hint?: string }
  | { step: 'code' }
  /** Ruling 391: locked, limited or paused, with the moment (ms) the wait ends. */
  | { step: 'locked'; wait: LoginWait; until: number | null }
  | { step: 'privacy'; privacy: PrivacyNotice }
  | { step: 'pick_firm'; firms: FirmChoice[] }
  | { step: 'done'; firm: FirmChoice };

const REDUCE = '(prefers-reduced-motion: reduce)';

function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(
    () => typeof window.matchMedia === 'function' && window.matchMedia(REDUCE).matches,
  );
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia(REDUCE);
    const on = () => setReduced(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return reduced;
}

/**
 * The myGroNext sign-in: phone → code → (privacy | pick_firm) → done.
 * Credentials never touch page script: the API sets __Host- cookies (web), and nothing is
 * stored in the browser by this page.
 */
export function LoginPage({
  notice,
  onDone,
  onCodeStep,
  onSignedIn,
}: {
  /** Review 09-12 L2: why the server ended the last session (role changed, access stopped). */
  notice?: string | undefined;
  onDone(done: LoginDone): void;
  /** Sign-in speed (09-12-2026): the code was sent; the signed-in app may start downloading. */
  onCodeStep?(): void;
  /** Sign-in speed: the session cookie is set; `/me` may be asked while the tick shows. */
  onSignedIn?(): void;
}) {
  const callHref = useCallHref();
  const [state, setState] = useState<State>(
    notice === undefined ? { step: 'phone' } : { step: 'phone', hint: notice },
  );
  const [mobile, setMobile] = useState('');
  const [accepted, setAccepted] = useState<string | undefined>();
  const [error, setError] = useState('');
  const [showPrivacy, setShowPrivacy] = useState(false);
  const reduced = useReducedMotion();

  const next = useCallback((s: LoginStep) => {
    setError('');
    if (s.next === 'privacy') setState({ step: 'privacy', privacy: s.privacy });
    else if (s.next === 'pick_firm') setState({ step: 'pick_firm', firms: s.firms });
    else setState({ step: 'done', firm: s.firm });
  }, []);

  const complete = async (body: { acceptPrivacyVersion?: string; firmId?: string }) => {
    try {
      next(await apiPost('/auth/complete', body, LoginStep));
    } catch (err) {
      if (err instanceof ApiError && err.code === 'login_ticket_missing')
        setState({ step: 'phone', hint: hintFor(err) });
      else setError(hintFor(err));
    }
  };

  const back = useCallback((hint?: string) => setState({ step: 'phone', hint }), []);

  // Design I1: focus follows the step, so a screen reader hears the new screen. The number
  // field takes focus on a computer (fine pointer); elsewhere the title does, as the design's
  // setStep(). The code step focuses its own field. Not on first load: the page opens as is.
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    if (state.step === 'code') return;
    const fine =
      typeof window.matchMedia === 'function' && !window.matchMedia('(pointer: coarse)').matches;
    const target =
      state.step === 'phone' && fine
        ? document.getElementById('phone')
        : document.querySelector<HTMLElement>('.login .step .title');
    target?.focus({ preventScroll: true });
    if (typeof window.scrollTo === 'function') {
      try {
        window.scrollTo(0, 0);
      } catch {
        // jsdom has no scrolling.
      }
    }
  }, [state.step]);
  const locked = useCallback((wait: LoginWait, typed?: string) => {
    if (typed !== undefined) setMobile(typed);
    setState({ step: 'locked', wait, until: waitUntil(wait, Date.now()) });
  }, []);
  const firm = state.step === 'done' ? state.firm : null;
  const onCode = state.step === 'code';
  const signedIn = state.step === 'done';
  useEffect(() => {
    if (onCode) onCodeStep?.();
  }, [onCode, onCodeStep]);
  useEffect(() => {
    if (signedIn) onSignedIn?.();
  }, [signedIn, onSignedIn]);
  const open = useCallback(() => {
    if (firm) onDone({ firm });
  }, [firm, onDone]);

  let step;
  switch (state.step) {
    case 'phone':
      step = (
        <PhoneStep
          initialMobile={mobile}
          initialHint={state.hint}
          onSent={(m) => {
            setMobile(m);
            setState({ step: 'code' });
          }}
          onLocked={locked}
        />
      );
      break;
    case 'code':
      step = <CodeStep mobile={mobile} onBack={back} onStep={next} onLocked={locked} />;
      break;
    case 'locked':
      step = (
        <LockedStep
          wait={state.wait}
          until={state.until}
          onOther={() => {
            setMobile('');
            setState({ step: 'phone' });
          }}
          onRetry={() => setState({ step: 'phone' })}
        />
      );
      break;
    case 'privacy':
      step = (
        <PrivacyStep
          privacy={state.privacy}
          error={error}
          onAccept={async (version) => {
            setAccepted(version);
            await complete({ acceptPrivacyVersion: version });
          }}
        />
      );
      break;
    case 'pick_firm':
      step = (
        <FirmStep
          firms={state.firms}
          error={error}
          onPick={(firmId) =>
            complete({ ...(accepted && { acceptPrivacyVersion: accepted }), firmId })
          }
        />
      );
      break;
    case 'done':
      step = <DoneStep firm={state.firm} onOpen={open} />;
      break;
  }

  const year = new Date().getFullYear();
  const onPhone = state.step === 'phone';
  const togglePrivacy = () => setShowPrivacy((v) => !v);
  return (
    <div className={`login${reduced ? ' reduced-motion' : ''}`} data-step={state.step}>
      <div className="page">
        {onPhone && (
          // The logo row with Help (Ruling 434): over the scene on a phone; across the top of a
          // computer's window (logo over the left column, Help at the right).
          <div className="top">
            <img className="top-logo" src={logo} alt="myGroNext" width={148} height={26} />
            {callHref && (
              <a className="help-link" href={callHref}>
                Help
              </a>
            )}
          </div>
        )}
        {onPhone && <ShowcaseTop />}
        <main className="sheet">
          {!onPhone && (
            <header className="bar">
              {state.step !== 'done' && (
                <button
                  type="button"
                  className="bar-back"
                  aria-label={state.step === 'code' ? 'Change number' : 'Back'}
                  onClick={() => back()}
                >
                  <BackIcon />
                </button>
              )}
              <img className="bar-logo" src={logo} alt="myGroNext" width={148} height={26} />
              {callHref && (
                <a className="help-link" href={callHref}>
                  Help
                </a>
              )}
            </header>
          )}
          <div className="inner">
            <img className="logo-top" src={logo} alt="myGroNext" width={200} height={35} />
            <div className="card">
              <div className="steps" key={state.step}>
                {step}
              </div>
              {onPhone && (
                <>
                  <p className="legal">
                    By continuing, you agree to GroNext&apos;s <a href="/terms">Terms of use</a> and{' '}
                    <button
                      type="button"
                      className="link inline"
                      aria-expanded={showPrivacy}
                      aria-controls="privacy-notice"
                      onClick={togglePrivacy}
                    >
                      Privacy notice
                    </button>
                    .
                  </p>
                  <p className="help">
                    <strong>New to myGroNext?</strong> Contact GroNext team to get your login.
                  </p>
                </>
              )}
              {showPrivacy && (
                <section className="notice" id="privacy-notice" aria-label="Privacy notice">
                  {PRIVACY_NOTICE.en.split('\n\n').map((para) => (
                    <p key={para}>{para}</p>
                  ))}
                  {PRIVACY_NOTICE.dataContact && (
                    <p>
                      Data contact:{' '}
                      <a href={`mailto:${PRIVACY_NOTICE.dataContact}`}>
                        {PRIVACY_NOTICE.dataContact}
                      </a>
                    </p>
                  )}
                </section>
              )}
            </div>
          </div>
          <footer className="foot">
            <nav aria-label="Footer">
              {/* The public privacy policy page (owner 26-11-2026), a plain page at /privacy. */}
              <a href="/privacy">Privacy policy</a>
              {callHref && <a href={callHref}>Help</a>}
            </nav>
            <p>&copy; {year} GroNext Future Private Limited</p>
          </footer>
        </main>
        {onPhone && <ShowcaseMore />}
      </div>
    </div>
  );
}
