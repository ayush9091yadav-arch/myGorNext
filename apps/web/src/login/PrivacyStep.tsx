import { useState } from 'react';
import { FULL_NOTICE_LINK, type PrivacyNotice } from '@mygronext/shared';
import { PrivacyNoticePage } from './PrivacyNoticePage';

interface Props {
  privacy: PrivacyNotice;
  error: string;
  onAccept(version: string): Promise<void>;
}

/**
 * First sign-in (security design §10): the privacy notice in English. Only "I agree" continues; reading agrees to nothing.
 */
export function PrivacyStep({ privacy, error, onAccept }: Props) {
  const [busy, setBusy] = useState(false);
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

  if (full) return <PrivacyNoticePage onBack={() => setFull(false)} />;
  return (
    <section className="step step-privacy" aria-labelledby="t-privacy">
      <h1 id="t-privacy" className="title" tabIndex={-1}>
        Before you start
      </h1>
      <p className="lede">How GroNext uses your details in myGroNext.</p>
      <div className="notice" lang="en-IN" tabIndex={0}>
        {privacy.en.split('\n\n').map((para) => (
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
