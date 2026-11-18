import { NUMBER_LOCKED_COPY, NUMBER_LOCKED_TITLE } from '@mygronext/shared';
import { callUrl } from './contact';
import { CallIcon, LockIcon } from './icons';

/**
 * The number is locked (`login_locked`, Ruling 57: 3 codes used up by wrong tries in 24 h).
 * Same screen as the design's locked state: the sales team can unlock it; another number can
 * be used meanwhile.
 */
export function LockedStep({ onOther }: { onOther(): void }) {
  return (
    <section className="step step-locked" aria-labelledby="t-locked">
      <div className="state-ic lock" aria-hidden="true">
        <LockIcon />
      </div>
      <h1 id="t-locked" className="title" tabIndex={-1}>
        {NUMBER_LOCKED_TITLE}
      </h1>
      <p className="lede">{NUMBER_LOCKED_COPY}</p>
      <a className="btn act wide" href={callUrl()}>
        <CallIcon />
        Call sales team
      </a>
      <div className="meta">
        <button type="button" className="link" onClick={onOther}>
          Use another number
        </button>
      </div>
    </section>
  );
}
