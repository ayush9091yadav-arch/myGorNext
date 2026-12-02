import { useRef, useState, type KeyboardEvent } from 'react';
import { FULL_NOTICE_LINK, type PrivacyNotice } from '@mygronext/shared';
import { PrivacyNoticePage } from './PrivacyNoticePage';

interface Props {
  privacy: PrivacyNotice;
  error: string;
  onAccept(version: string): Promise<void>;
}

const LANGS = [
  { key: 'en', label: 'English', lang: 'en-IN' },
  { key: 'gu', label: 'ગુજરાતી', lang: 'gu' },
  { key: 'hi', label: 'हिन्दी', lang: 'hi' },
] as const;
type Lang = (typeof LANGS)[number]['key'];

/**
 * First sign-in (security design §10): the privacy notice in English, Gujarati and Hindi.
 * Only "I agree" continues; reading or switching language agrees to nothing. A language whose
 * text is not supplied yet has no tab (a release build refuses missing texts).
 */
export function PrivacyStep({ privacy, error, onAccept }: Props) {
  const langs = LANGS.filter((l) => privacy[l.key].trim().length > 0);
  const [lang, setLang] = useState<Lang>(langs[0]?.key ?? 'en');
  const [busy, setBusy] = useState(false);
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  // Ruling 398: "Read the full privacy notice" opens the owner's full text in place.
  const [full, setFull] = useState(false);

  const accept = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await onAccept(privacy.version);
    } finally {
      setBusy(false);
    }
  };

  const onKey = (e: KeyboardEvent, i: number) => {
    const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    const n = (i + d + langs.length) % langs.length;
    const next = langs[n];
    if (!next) return;
    setLang(next.key);
    tabs.current[n]?.focus();
  };

  const current = LANGS.find((l) => l.key === lang) ?? LANGS[0];
  if (full) return <PrivacyNoticePage onBack={() => setFull(false)} />;
  return (
    <section className="step step-privacy" aria-labelledby="t-privacy">
      <h1 id="t-privacy" className="title" tabIndex={-1}>
        Before you start
      </h1>
      <p className="lede">How GroNext uses your details in myGroNext.</p>
      {langs.length > 1 && (
        <div className="tabs" role="tablist" aria-label="Language">
          {langs.map((l, i) => (
            <button
              key={l.key}
              ref={(el) => {
                tabs.current[i] = el;
              }}
              type="button"
              role="tab"
              id={`tab-${l.key}`}
              lang={l.lang}
              aria-selected={l.key === lang}
              aria-controls="privacy-panel"
              tabIndex={l.key === lang ? 0 : -1}
              onClick={() => setLang(l.key)}
              onKeyDown={(e) => onKey(e, i)}
            >
              {l.label}
            </button>
          ))}
        </div>
      )}
      <div
        className="notice"
        id="privacy-panel"
        role="tabpanel"
        aria-labelledby={langs.length > 1 ? `tab-${lang}` : 't-privacy'}
        lang={current.lang}
        tabIndex={0}
      >
        {privacy[lang].split('\n\n').map((para) => (
          <p key={para}>{para}</p>
        ))}
        {privacy.dataContact && (
          <p lang="en-IN">
            Data contact: <a href={`mailto:${privacy.dataContact}`}>{privacy.dataContact}</a>
          </p>
        )}
        <p>
          <button type="button" className="link" onClick={() => setFull(true)}>
            {FULL_NOTICE_LINK}
          </button>
        </p>
      </div>
      <p className={`msg${error ? ' bad' : ''}`} role="status">
        {error}
      </p>
      <button
        className={`btn primary${busy ? ' busy' : ''}`}
        type="button"
        aria-busy={busy ? 'true' : undefined}
        onClick={() => void accept()}
      >
        <span className="btn-label">I agree</span>
        <span className="spin" aria-hidden="true" />
      </button>
    </section>
  );
}
