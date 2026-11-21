import type { ReactNode } from 'react';
import {
  AGEING_KEYS,
  AGEING_LABEL,
  callUrl,
  shortInr,
  toPaise,
  type Ageing,
  type Badge,
  type DocType,
  type Role,
} from '@mygronext/shared';
import { formatDrCr, formatInr } from './format';
import { Icon, type IconName } from './icons';

/** Class names, skipping the false ones. */
export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');

/** C7: a section title with an optional "See all" link on the right. */
export function SectionHeader({
  id,
  title,
  href,
  linkLabel = 'See all',
  level = 2,
}: {
  id: string;
  title: ReactNode;
  href?: string;
  linkLabel?: string;
  level?: 2 | 3;
}) {
  const H = level === 2 ? 'h2' : 'h3';
  return (
    <div className="sec-head">
      <H id={id} className="sec-title">
        {title}
      </H>
      {href && (
        <a className="see-all" href={href}>
          {linkLabel}
          <Icon name="chevron" size={16} />
        </a>
      )}
    </div>
  );
}

/** C11: IN / CN / GR / RCT / JE / PS / DT. */
export function TypeChip({ code }: { code: DocType | null }) {
  if (!code) return null;
  // the trailing space keeps "IN 1234" one phrase for screen readers and copy-paste
  return (
    <>
      <span className={`tchip tchip-${code}`}>{code}</span>{' '}
    </>
  );
}

/** C10: Overdue / Due soon / Paid / Part paid / Credit; never colour alone (the words show). */
export function StatusBadge({ badge }: { badge: Badge }) {
  return <span className={`badge badge-${badge.tone}`}>{badge.text}</span>;
}

/** C12: "Show all 9 open items ›". */
export function CountLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a className="count-link" href={href}>
      {children}
      <Icon name="chevron" size={16} />
    </a>
  );
}

/** C5: the ageing of what is owed, each segment labelled with its amount (never colour alone). */
export function AgeingBar({ ageing, href }: { ageing: Ageing; href?: string }) {
  const total = toPaise(ageing.total);
  if (total <= 0n) return null;
  const parts = AGEING_KEYS.map((k) => ({ k, p: toPaise(ageing[k]) })).filter((x) => x.p > 0n);
  const body = (
    <>
      <div className="age-bar" aria-hidden="true">
        {parts.map(({ k, p }) => (
          <span
            key={k}
            className={`age-seg age-${k}`}
            style={{ flexGrow: Number((p * 1000n) / total) || 1 }}
          />
        ))}
      </div>
      <dl className="age-legend">
        {AGEING_KEYS.map((k) => (
          <div key={k} className={cx('age-item', toPaise(ageing[k]) === 0n && 'age-zero')}>
            <dt>
              <span className={`age-dot age-${k}`} aria-hidden="true" />
              {AGEING_LABEL[k]}
            </dt>
            <dd>{shortInr(ageing[k])}</dd>
          </div>
        ))}
      </dl>
    </>
  );
  return (
    <section className="ageing" aria-label="Ageing of what is owed">
      {href ? (
        <a
          className="ageing-link"
          href={href}
          aria-label="Ageing of what is owed: open Outstanding"
        >
          {body}
        </a>
      ) : (
        body
      )}
    </section>
  );
}

/** C16: the last thing on a page before the tab bar. A call, never WhatsApp. */
export function HelpCard({
  lead = 'Need help?',
  text = 'Call your GroNext team',
}: {
  lead?: string;
  text?: string;
}) {
  return (
    <a className="help-card" href={callUrl()}>
      <span className="help-ic" aria-hidden="true">
        <Icon name="phone" size={22} />
      </span>
      <span className="help-text">
        <b>{lead}</b> {text}
      </span>
      <Icon name="arrow" size={20} className="help-go" />
    </a>
  );
}

/** C3 item: a round tinted icon with a one-line label (a link or a button). */
export function QuickAction({
  icon,
  label,
  href,
  onClick,
  busy,
}: {
  icon: IconName;
  label: string;
  href?: string;
  onClick?: () => void;
  busy?: boolean;
}) {
  const inner = (
    <>
      <span className="qa-circle" aria-hidden="true">
        <Icon name={icon} size={22} />
      </span>
      <span className="qa-label">{label}</span>
    </>
  );
  return (
    <li className="qa">
      {href ? (
        <a href={href}>{inner}</a>
      ) : (
        <button
          type="button"
          onClick={onClick}
          disabled={busy}
          aria-busy={busy ? 'true' : undefined}
        >
          {inner}
        </button>
      )}
    </li>
  );
}

/** C26: a placeholder the shape of the module, shown while it loads. */
export function Skeleton({ rows = 3, className }: { rows?: number; className?: string }) {
  return (
    <div className={cx('skel', className)} aria-hidden="true">
      {Array.from({ length: rows }, (_, i) => (
        <span key={i} className="skel-line" />
      ))}
    </div>
  );
}

/** A document-type glyph for tiles (each type its own shape, not only its own colour). */
export const DOC_GLYPH: Readonly<Record<string, IconName>> = {
  IN: 'invoice',
  CN: 'creditNote',
  GR: 'goodsReturn',
  RCT: 'receipt',
  JE: 'journal',
  STMT: 'statement',
};

/** "₹26,67,706" with the paise small and the Dr/Cr after it: the money band's lead figure. */
export function BigAmount({ value }: { value: string }) {
  const text = formatDrCr(value);
  const m = /^(₹[\d,]+)(\.\d{2})( (?:Dr|Cr))?$/.exec(text);
  if (!m) return <>{text}</>;
  return (
    <>
      {m[1]}
      <span className="paise">{m[2]}</span>
      {m[3] && <span className="drcr">{m[3]}</span>}
    </>
  );
}

/** A short amount on screen with the full figure for screen readers (and tests). */
export function Short({ value }: { value: string }) {
  return (
    <>
      <span aria-hidden="true">{shortInr(value)}</span>
      <span className="sr-only">{formatInr(value)}</span>
    </>
  );
}

export const ROLE_NAME: Readonly<Record<Role, string>> = {
  owner: 'Owner',
  accounts: 'Accounts',
  purchaser: 'Purchaser',
  viewer: 'Viewer',
};
