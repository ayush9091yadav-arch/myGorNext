import { useEffect, useRef } from 'react';
import { noticeBlocks, type NoticeSpan } from '@mygronext/shared';

const spans = (s: readonly NoticeSpan[]) =>
  s.map((x, i) => (x.bold ? <strong key={i}>{x.text}</strong> : <span key={i}>{x.text}</span>));

/**
 * Ruling 398: the full myGroNext privacy notice (the owner's text, FULL_PRIVACY_NOTICE_MD),
 * opened from "Read the full privacy notice" on the consent step. Reading it agrees to nothing.
 */
export function PrivacyNoticePage({ onBack }: { onBack: () => void }) {
  const top = useRef<HTMLButtonElement>(null);
  useEffect(() => top.current?.focus(), []);
  return (
    <section className="step step-privacy privacy-full" aria-label="myGroNext privacy notice">
      <button ref={top} type="button" className="link" onClick={onBack}>
        Back
      </button>
      <div className="notice" lang="en-IN" tabIndex={0}>
        {noticeBlocks().map((b, i) => {
          if (b.kind === 'rule') return <hr key={i} />;
          if (b.kind === 'item')
            return (
              <p key={i} className="notice-item">
                • {spans(b.spans)}
              </p>
            );
          if (b.kind === 'para') return <p key={i}>{spans(b.spans)}</p>;
          if (b.level === 1)
            return (
              <h1 key={i} className="title">
                {spans(b.spans)}
              </h1>
            );
          if (b.level === 2) return <h2 key={i}>{spans(b.spans)}</h2>;
          return <h3 key={i}>{spans(b.spans)}</h3>;
        })}
      </div>
      <button type="button" className="btn" onClick={onBack}>
        Back
      </button>
    </section>
  );
}
