import type { ReactNode } from 'react';
import { istParts } from './format';
import { ErrorState } from './EmptyState';
import type { AccountQuery } from './useAccountQuery';

const HOUR_MS = 60 * 60_000;

/**
 * "Updated dd-MM-yyyy, hh:mm" (India time) as a quiet muted line, when the figures are over an
 * hour old (C20). Owner 11-12-2026 ("No need to show this"): the tinted "These figures were last
 * updated … may not include today's latest entries." note is gone; only the grey line stays.
 */
export function AsOf({ asOf, extra }: { asOf: string; extra?: string }) {
  const { date, time } = istParts(asOf);
  const old = Date.now() - new Date(asOf).getTime() > HOUR_MS;
  if (!old) return null;
  return (
    <div className="asof">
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
export function AccountNotice({
  q,
  loading,
  level,
}: {
  q: AccountQuery<unknown>;
  loading?: ReactNode;
  /** Review P1 point 64: 3 when the error block sits inside a module (Home). */
  level?: 2 | 3;
}) {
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
      // review P1 point 64: the error block (busy says busy, never "check your connection")
      return (
        <ErrorState
          what="Your account figures"
          code={q.code}
          onRetry={q.retry}
          {...(level ? { level } : {})}
        />
      );
  }
}
