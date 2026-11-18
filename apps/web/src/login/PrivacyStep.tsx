import { useState } from 'react';
import type { PrivacyNotice } from '@mygronext/shared';

interface Props {
  privacy: PrivacyNotice;
  error: string;
  onAccept(version: string): Promise<void>;
}

/** First sign-in (security design §10): the privacy notice must be accepted to go on. */
export function PrivacyStep({ privacy, error, onAccept }: Props) {
  const [busy, setBusy] = useState(false);
  const accept = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await onAccept(privacy.version);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="step step-privacy" aria-labelledby="t-privacy">
      <h1 id="t-privacy" className="title" tabIndex={-1}>
        Before you start
      </h1>
      <p className="lede">How GroNext uses your details on the partner portal.</p>
      <div className="notice" tabIndex={0} aria-label="Privacy notice">
        {privacy.en.split('\n\n').map((para) => (
          <p key={para}>{para}</p>
        ))}
        {privacy.dataContact && (
          <p>
            Data contact: <a href={`mailto:${privacy.dataContact}`}>{privacy.dataContact}</a>
          </p>
        )}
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
        <span className="btn-label">Accept and continue</span>
        <span className="spin" aria-hidden="true" />
      </button>
    </section>
  );
}
