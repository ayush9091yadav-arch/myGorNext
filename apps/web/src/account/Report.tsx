import { useId, useState, type FormEvent } from 'react';
import {
  ISSUE_STATUS_LABELS,
  ISSUE_TEXT_MAX,
  ISSUE_TEXT_MIN,
  ISSUE_TYPE_LABELS,
  IssueCreatedResponse,
  IssueType,
  IssuesResponse,
  cleanIssueText,
  issueRef,
  issueReplyLine,
  type Issue,
  type IssueStatus,
} from '@mygronext/shared';
import { ApiError, apiPost } from '../api/client';
import { istParts } from './format';
import { HelpCard, SectionHeader, Skeleton, cx } from './ui';
import { useAccountQuery } from './useAccountQuery';

const STATUS_TONE: Readonly<Record<IssueStatus, string>> = {
  open: 'badge-soon',
  in_progress: 'badge-part',
  resolved: 'badge-paid',
};

/** The words for an error the API may send back on a report. */
function sendError(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.code === 'issue_text_too_short')
      return `Write at least ${ISSUE_TEXT_MIN} characters, so we know what to look at.`;
    if (err.code === 'issue_text_too_long')
      return `Keep it under ${ISSUE_TEXT_MAX.toLocaleString('en-IN')} characters.`;
    if (err.code === 'issue_limit')
      return 'You have sent as many reports as we can take for now. Please call your GroNext team.';
    if (err.code === 'network') return 'Not sent: check your connection and try again.';
  }
  return 'Not sent. Please try again in a minute.';
}

const when = (iso: string) => istParts(iso).date;

/** One report: reference, type, status, the reply line while it is not resolved, and the text. */
function ReportRow({ issue }: { issue: Issue }) {
  return (
    <li className="report-row">
      <div className="report-top">
        <b className="report-type">{ISSUE_TYPE_LABELS[issue.type]}</b>
        <span className={cx('badge', STATUS_TONE[issue.status])}>
          {ISSUE_STATUS_LABELS[issue.status]}
        </span>
      </div>
      <p className="report-meta">
        {issue.ref}, sent {when(issue.createdAt)}
        {issue.status !== 'open' && issue.updatedAt !== issue.createdAt
          ? `, updated ${when(issue.updatedAt)}`
          : ''}
      </p>
      {/* Plain text only: React renders it as text, line breaks kept by CSS. Never HTML. */}
      <p className="report-text">{issue.text}</p>
      {issue.status !== 'resolved' && <p className="report-reply">{issueReplyLine(issue.type)}</p>}
    </li>
  );
}

/**
 * `#report` (plan 9, ruling 141): every role may report a problem in plain text and follow its
 * status. The firm and the person come from the session; a person sees only their own reports in
 * this firm. Sales Connect routes it; the partner sees Open / In progress / Resolved and the reply
 * line, never a countdown or the staff's notes.
 */
export function Report() {
  const ids = useId();
  const [type, setType] = useState<IssueType | ''>('');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<Issue | null>(null);
  const list = useAccountQuery('/issues', IssuesResponse);

  const cleaned = cleanIssueText(text);
  const count = [...cleaned].length;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (type === '') {
      setError('Choose what the problem is about.');
      return;
    }
    if (count < ISSUE_TEXT_MIN) {
      setError(`Write at least ${ISSUE_TEXT_MIN} characters, so we know what to look at.`);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const r = await apiPost('/issues', { type, text }, IssueCreatedResponse);
      setSent(r.data);
      setType('');
      setText('');
      list.retry();
    } catch (err) {
      setError(sendError(err));
    } finally {
      setBusy(false);
    }
  }

  const items = list.state === 'ok' ? (list.data?.items ?? []) : [];

  return (
    <section className="page report" aria-labelledby="t-report">
      <div className="page-head">
        <h1 id="t-report" className="page-title" tabIndex={-1}>
          Report a problem
        </h1>
        <p className="report-intro">
          Tell us what is wrong and the right person at GroNext picks it up. We reply within 1
          working day.
        </p>
      </div>

      <form className="mod report-form" onSubmit={submit} noValidate aria-labelledby="h-new">
        <SectionHeader id="h-new" title="New report" />
        <label className="report-label" htmlFor={`${ids}-type`}>
          What is it about?
        </label>
        <select
          id={`${ids}-type`}
          className="report-input"
          value={type}
          onChange={(e) => {
            setType(e.target.value as IssueType | '');
            setSent(null);
          }}
        >
          <option value="">Choose one</option>
          {IssueType.options.map((t) => (
            <option key={t} value={t}>
              {ISSUE_TYPE_LABELS[t]}
            </option>
          ))}
        </select>
        <label className="report-label" htmlFor={`${ids}-text`}>
          What happened?
        </label>
        <textarea
          id={`${ids}-text`}
          className="report-input report-area"
          rows={6}
          maxLength={ISSUE_TEXT_MAX}
          value={text}
          aria-describedby={`${ids}-hint`}
          placeholder="For example: invoice IN 2610041 is not in my documents."
          onChange={(e) => {
            setText(e.target.value);
            setSent(null);
          }}
        />
        <p id={`${ids}-hint`} className="report-hint">
          <span>Plain text. Do not include passwords or codes.</span>
          <span className={cx('report-count', count > ISSUE_TEXT_MAX && 'bad')}>
            {count.toLocaleString('en-IN')} / {ISSUE_TEXT_MAX.toLocaleString('en-IN')}
          </span>
        </p>
        {type === 'privacy' && (
          <p className="report-note">
            A privacy request (a copy of your data, a correction, or closing your login) is
            acknowledged within 1 working day.
          </p>
        )}
        <div aria-live="polite">
          {error && (
            <p className="msg bad" role="alert">
              {error}
            </p>
          )}
          {sent && (
            <p className="msg good" role="status">
              Sent. Your reference is {issueRef(sent.id)}. {issueReplyLine(sent.type)}.
            </p>
          )}
        </div>
        <button type="submit" className={cx('btn primary report-send', busy && 'busy')}>
          <span className="btn-label">Send report</span>
        </button>
      </form>

      <section className="mod" aria-labelledby="h-mine">
        <SectionHeader id="h-mine" title="Your reports" />
        {list.state === 'loading' ? (
          <Skeleton rows={3} />
        ) : list.state === 'ok' && items.length === 0 ? (
          <p className="report-empty">You have not reported a problem in the last 6 months.</p>
        ) : list.state === 'ok' ? (
          <ul className="report-list">
            {items.map((i) => (
              <ReportRow key={i.id} issue={i} />
            ))}
          </ul>
        ) : (
          <p className="report-empty">
            Your reports could not be loaded.{' '}
            <button type="button" className="link" onClick={list.retry}>
              Try again
            </button>
          </p>
        )}
      </section>

      <HelpCard lead="Rather talk to us?" text="Call your GroNext team" />
    </section>
  );
}
