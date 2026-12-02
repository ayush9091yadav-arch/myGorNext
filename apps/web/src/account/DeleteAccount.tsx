import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { z } from 'zod';
import {
  ACCOUNT_DELETION_CODE_LINE,
  ACCOUNT_DELETION_DELETED,
  ACCOUNT_DELETION_DELETED_HEAD,
  ACCOUNT_DELETION_FULL_USE,
  ACCOUNT_DELETION_HANDOVER_TEXT,
  ACCOUNT_DELETION_INTRO,
  ACCOUNT_DELETION_KEPT,
  ACCOUNT_DELETION_KEPT_HEAD,
  ACCOUNT_DELETION_NOTE_LABEL,
  ACCOUNT_DELETION_NOTE_MAX,
  ACCOUNT_DELETION_STATE_TEXT,
  ACCOUNT_DELETION_STATUS_LABELS,
  ACCOUNT_DELETION_TITLE,
  ACCOUNT_DELETION_USUAL,
  AccountDeletionCodeResponse,
  AccountDeletionCreated,
  AccountDeletionState,
  OTP_LENGTH,
  accountDeletionErrorText,
  accountDeletionNoteProblem,
  cleanAccountDeletionNote,
  isAccountDeletionOpen,
  type AccountDeletionRequest,
} from '@mygronext/shared';
import { ApiError, apiGet, apiPost } from '../api/client';
import { istParts } from './format';
import { followDeletionState } from './erased';
import { HelpCard, SectionHeader, Skeleton, cx } from './ui';
import './delete-account.css';

const errorOf = (err: unknown): string =>
  accountDeletionErrorText(err instanceof ApiError ? err.code : 'network');

/** What is deleted, what is kept, how long it takes: one text for the app, the page and the public page. */
export function DeletionInfo({ headingLevel = 2 }: { headingLevel?: 2 | 3 }) {
  const H = headingLevel === 2 ? 'h2' : 'h3';
  return (
    <div className="del-info">
      <p>{ACCOUNT_DELETION_INTRO}</p>
      <H className="del-h">{ACCOUNT_DELETION_DELETED_HEAD}</H>
      <ul>
        {ACCOUNT_DELETION_DELETED.map((x) => (
          <li key={x}>{x}</li>
        ))}
      </ul>
      <H className="del-h">{ACCOUNT_DELETION_KEPT_HEAD}</H>
      <p>{ACCOUNT_DELETION_KEPT}</p>
      <p className="del-usual">{ACCOUNT_DELETION_USUAL}</p>
      <p className="del-meta">{ACCOUNT_DELETION_FULL_USE}</p>
    </div>
  );
}

/** Where the request stands: the state and its words, Cancel while it waits, Ask again after. */
export function DeletionStatus({
  request,
  busy,
  error,
  onCancel,
  onAskAgain,
}: {
  request: AccountDeletionRequest;
  busy: boolean;
  error: string;
  onCancel: () => void;
  onAskAgain: () => void;
}) {
  const lost = request.handover === 'not_received';
  const open = isAccountDeletionOpen(request.status) && !lost;
  const handover = ACCOUNT_DELETION_HANDOVER_TEXT[request.handover];
  return (
    <section className="mod del-status" aria-labelledby="h-del-status">
      <SectionHeader id="h-del-status" title="Your request" />
      <p className="del-state" role="status">
        {request.cancelling
          ? 'Cancelling'
          : lost
            ? 'Not received'
            : ACCOUNT_DELETION_STATUS_LABELS[request.status]}
      </p>
      <p className="del-meta">
        {request.ref}, asked {istParts(request.createdAt).date}
      </p>
      <p>
        {request.cancelling
          ? 'Your cancel is on its way to GroNext.'
          : lost
            ? ''
            : ACCOUNT_DELETION_STATE_TEXT[request.status]}
      </p>
      {open && request.handover === 'sending' && handover !== null && (
        <p className="del-meta">{handover}</p>
      )}
      {lost && <p className="msg bad">{handover}</p>}
      {request.status === 'rejected' && request.reason !== null && (
        <div className="del-reason">
          <h3 className="del-h">GroNext says</h3>
          {/* Plain text only: React renders it as text, never HTML. */}
          <p className="del-reason-text">{request.reason}</p>
        </div>
      )}
      {error !== '' && (
        <p className="msg bad" role="alert">
          {error}
        </p>
      )}
      {open && !request.cancelling && (
        <button
          type="button"
          className={cx('btn act', busy && 'busy')}
          disabled={busy}
          onClick={onCancel}
        >
          Cancel this request
        </button>
      )}
      {!open && request.status !== 'approved' && (
        <button type="button" className="btn primary del-act" onClick={onAskAgain}>
          <span className="btn-label">Ask again</span>
        </button>
      )}
    </section>
  );
}

type Stage = 'loading' | 'failed' | 'form' | 'code' | 'status';

/**
 * `#delete-account` (Rulings 501-510): every role asks for its own login to be deleted. The
 * explanation and an optional note, then a fresh code sent to the person's own mobile, then the
 * request's state. The person keeps full use of the app while it waits. Also where the public
 * page's "Sign in to request" lands.
 */
export function DeleteAccount() {
  const ids = useId();
  const [stage, setStage] = useState<Stage>('loading');
  const [request, setRequest] = useState<AccountDeletionRequest | null>(null);
  const [note, setNote] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [sentAt, setSentAt] = useState(0);
  const [, tick] = useState(0);
  const seen = useRef(false);

  const load = useCallback(async () => {
    setStage('loading');
    try {
      const res = await apiGet('/me/account-deletion', AccountDeletionState);
      followDeletionState(res.data.request);
      setRequest(res.data.request);
      setStage(res.data.request === null ? 'form' : 'status');
    } catch {
      setStage('failed');
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (stage !== 'code') return;
    const id = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(id);
  }, [stage]);
  const resendLeft = Math.max(0, 60 - Math.floor((Date.now() - sentAt) / 1000));

  // A rejection read once is the notice read.
  useEffect(() => {
    if (stage === 'status' && request?.status === 'rejected' && request.unseen && !seen.current) {
      seen.current = true;
      void apiPost('/me/account-deletion/seen', {}, z.unknown()).catch(() => undefined);
    }
  }, [stage, request]);

  async function sendCode(e?: FormEvent) {
    e?.preventDefault();
    if (busy) return;
    if (accountDeletionNoteProblem(cleanAccountDeletionNote(note)) !== null) {
      setError(accountDeletionErrorText('deletion_note_too_long'));
      return;
    }
    setBusy(true);
    setError('');
    try {
      await apiPost('/me/account-deletion/code', {}, AccountDeletionCodeResponse);
      setSentAt(Date.now());
      setCode('');
      setStage('code');
    } catch (err) {
      setError(errorOf(err));
    } finally {
      setBusy(false);
    }
  }

  async function confirm(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (code.length !== OTP_LENGTH) {
      setError(accountDeletionErrorText('deletion_code_wrong'));
      return;
    }
    setBusy(true);
    setError('');
    try {
      const res = await apiPost(
        '/me/account-deletion',
        { code, ...(note.trim() !== '' && { note }) },
        AccountDeletionCreated,
      );
      setRequest(res.data);
      setNote('');
      setCode('');
      setStage('status');
    } catch (err) {
      setError(errorOf(err));
      if (err instanceof ApiError && err.code !== 'deletion_code_wrong') setCode('');
    } finally {
      setBusy(false);
    }
  }

  async function cancel() {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      setRequest((await apiPost('/me/account-deletion/cancel', {}, AccountDeletionCreated)).data);
    } catch (err) {
      setError(errorOf(err));
      void load();
    } finally {
      setBusy(false);
    }
  }

  const count = [...(cleanAccountDeletionNote(note) ?? '')].length;

  return (
    <section className="page del" aria-labelledby="t-del">
      <div className="page-head">
        <a className="dd-back" href="#account">
          Back to You
        </a>
        <h1 id="t-del" className="page-title" tabIndex={-1}>
          {ACCOUNT_DELETION_TITLE}
        </h1>
      </div>

      {stage === 'loading' && <Skeleton rows={3} />}
      {stage === 'failed' && (
        <p className="report-empty">
          This could not be loaded.{' '}
          <button type="button" className="link" onClick={() => void load()}>
            Try again
          </button>
        </p>
      )}

      {stage === 'form' && (
        <form className="mod report-form" onSubmit={sendCode} noValidate aria-labelledby="h-del">
          <SectionHeader id="h-del" title={ACCOUNT_DELETION_TITLE} />
          <DeletionInfo headingLevel={3} />
          <label className="report-label" htmlFor={`${ids}-note`}>
            {ACCOUNT_DELETION_NOTE_LABEL}
          </label>
          <textarea
            id={`${ids}-note`}
            className="report-input report-area del-note"
            rows={4}
            maxLength={ACCOUNT_DELETION_NOTE_MAX}
            value={note}
            onChange={(e) => {
              setNote(e.target.value);
              setError('');
            }}
          />
          <p className="report-hint">
            <span />
            <span className="report-count">
              {count.toLocaleString('en-IN')} / {ACCOUNT_DELETION_NOTE_MAX.toLocaleString('en-IN')}
            </span>
          </p>
          <div aria-live="polite">
            {error !== '' && (
              <p className="msg bad" role="alert">
                {error}
              </p>
            )}
          </div>
          <button type="submit" className={cx('btn primary report-send', busy && 'busy')}>
            <span className="btn-label">Continue</span>
          </button>
        </form>
      )}

      {stage === 'code' && (
        <form className="mod report-form" onSubmit={confirm} noValidate aria-labelledby="h-code">
          <SectionHeader id="h-code" title="Confirm with a code" />
          <p>{ACCOUNT_DELETION_CODE_LINE}</p>
          <label className="report-label" htmlFor={`${ids}-code`}>
            Code
          </label>
          <input
            id={`${ids}-code`}
            className="report-input del-code"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={OTP_LENGTH}
            value={code}
            onChange={(e) => {
              setCode(e.target.value.replace(/\D/g, '').slice(0, OTP_LENGTH));
              setError('');
            }}
          />
          <div aria-live="polite">
            {error !== '' && (
              <p className="msg bad" role="alert">
                {error}
              </p>
            )}
          </div>
          <button type="submit" className={cx('btn primary report-send', busy && 'busy')}>
            <span className="btn-label">Delete my account</span>
          </button>
          <p className="del-links">
            <button type="button" className="link" onClick={() => setStage('form')}>
              Back
            </button>
            <button
              type="button"
              className="link"
              disabled={resendLeft > 0 || busy}
              onClick={() => void sendCode()}
            >
              {resendLeft > 0 ? `Send a new code in ${resendLeft} s` : 'Send a new code'}
            </button>
          </p>
        </form>
      )}

      {stage === 'status' && request !== null && (
        <DeletionStatus
          request={request}
          busy={busy}
          error={error}
          onCancel={() => void cancel()}
          onAskAgain={() => {
            setError('');
            seen.current = false;
            setStage('form');
          }}
        />
      )}

      <HelpCard lead="Rather talk to us?" text="Call your GroNext team" />
    </section>
  );
}
