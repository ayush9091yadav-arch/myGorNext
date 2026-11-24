import type { ReactNode } from 'react';
import { BUSY_TEXT } from '@mygronext/shared';
import { istParts } from './format';
import { Icon } from './icons';
import type { AccountQuery } from './useAccountQuery';

const HOUR_MS = 60 * 60_000;

/**
 * "Updated dd-MM-yyyy, hh:mm" (India time) as a quiet muted line. Only when the figures are over
 * an hour old does a note stand out (C20: tinted, with an icon), saying they may be behind.
 */
export function AsOf({ asOf, extra }: { asOf: string; extra?: string }) {
  const { date, time } = istParts(asOf);
  const old = Date.now() - new Date(asOf).getTime() > HOUR_MS;
  if (!old) return null;
  return (
    <div className="asof">
      {old && (
        <p className="asof-notice" role="note">
          <Icon name="clock" size={18} />
          <span>
            These figures were last updated at {time} and may not include today&apos;s latest
            entries.
          </span>
        </p>
      )}
      <p className="asof-line">
        Updated {date}, {time}
        {extra ? ` · ${extra}` : ''}
      </p>
    </div>
  );
}

/**
 * What to show instead of figures: loading, not yet synced, stale (no figures at all) or a
 * failed load. Renders nothing once the figures are in. `loading`: a page's own skeleton
 * (Ruling 406) in place of the loading line.
 */
export function AccountNotice({ q, loading }: { q: AccountQuery<unknown>; loading?: ReactNode }) {
  switch (q.state) {
    case 'ok':
    case 'off':
      return null;
    case 'loading':
      if (loading !== undefined) return <>{loading}</>;
      return (
        <p className="acct-loading" role="status">
          Loading your account figures…
        </p>
      );
    case 'not_synced':
      return (
        <p className="acct-notice" role="status">
          Your account is being set up. Please check back soon.
        </p>
      );
    case 'stale': {
      const at = q.asOf ? istParts(q.asOf) : null;
      return (
        <p className="acct-notice" role="status">
          Your account figures are being refreshed.
          {at && ` They were last updated ${at.date} ${at.time}.`}
        </p>
      );
    }
    case 'not_found':
    case 'error':
      return (
        <div className="acct-notice bad" role="status">
          {/* review P0 point 63: refused as busy, not a connection problem */}
          <p>
            {q.code === 'rate_limited' ? BUSY_TEXT : 'Your account figures could not be loaded.'}
          </p>
          <button type="button" className="link" onClick={q.retry}>
            Try again
          </button>
        </div>
      );
  }
}
