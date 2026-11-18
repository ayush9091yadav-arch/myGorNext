import { useCallback, useEffect, useState } from 'react';
import { type FirmChoice, LoginStep, PRIVACY_NOTICE, type PrivacyNotice } from '@mygronext/shared';
import { ApiError, apiPost } from '../api/client';
import logo from '../assets/gronext-logo.png';
import { Banner } from './Banner';
import { CodeStep } from './CodeStep';
import { callUrl } from './contact';
import { DoneStep } from './DoneStep';
import { FirmStep } from './FirmStep';
import { hintFor } from './messages';
import { PhoneStep } from './PhoneStep';
import { PrivacyStep } from './PrivacyStep';
import './login.css';

export interface LoginDone {
  firm: FirmChoice;
}

type State =
  | { step: 'phone'; hint?: string }
  | { step: 'code' }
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
 * The partner portal sign-in: phone → code → (privacy | pick_firm) → done.
 * Credentials never touch page script: the API sets __Host- cookies (web), and nothing is
 * stored in the browser by this page.
 */
export function LoginPage({ onDone }: { onDone(done: LoginDone): void }) {
  const [state, setState] = useState<State>({ step: 'phone' });
  const [mobile, setMobile] = useState('');
  const [accepted, setAccepted] = useState<string | undefined>();
  const [error, setError] = useState('');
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
  const firm = state.step === 'done' ? state.firm : null;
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
        />
      );
      break;
    case 'code':
      step = <CodeStep mobile={mobile} onBack={back} onStep={next} />;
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
  return (
    <div className={`login${reduced ? ' reduced-motion' : ''}`} data-step={state.step}>
      <main className="sheet">
        <header className="bar">
          <img className="bar-logo" src={logo} alt="GroNext" width={122} height={30} />
          <a className="help-btn" href={callUrl()}>
            Help
          </a>
        </header>
        <div className="inner">
          <img className="logo-top" src={logo} alt="GroNext" width={420} height={103} />
          <div className="card">
            <div className="steps" key={state.step}>
              {step}
            </div>
            {state.step === 'phone' && (
              <>
                <Banner />
                <p className="legal">
                  By continuing, you agree to GroNext&rsquo;s Terms of use and{' '}
                  <a href="#privacy-notice">Privacy notice</a>.
                </p>
                <p className="help">
                  <strong>New partner?</strong> Ask your GroNext sales contact.
                </p>
              </>
            )}
          </div>
        </div>
        <footer className="foot">
          <nav aria-label="Footer">
            <a href="#privacy-notice">Privacy</a>
            <a href={callUrl()}>Help</a>
          </nav>
          <details className="privacy" id="privacy-notice">
            <summary>Privacy notice</summary>
            {PRIVACY_NOTICE.en.split('\n\n').map((para) => (
              <p key={para}>{para}</p>
            ))}
            {PRIVACY_NOTICE.dataContact && (
              <p>
                Data contact:{' '}
                <a href={`mailto:${PRIVACY_NOTICE.dataContact}`}>{PRIVACY_NOTICE.dataContact}</a>
              </p>
            )}
          </details>
          <p>&copy; {year} GroNext Future Private Limited</p>
        </footer>
      </main>
    </div>
  );
}
