import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import {
  ORDER_ISSUE_HANDOVER_TEXT,
  ORDER_ISSUE_NOTE_MAX,
  ORDER_ISSUE_NOT_RMA_NOTE,
  ORDER_ISSUE_PHOTOS_MAX,
  ORDER_ISSUE_REPLY_BY,
  ORDER_ISSUE_REPLY_LINE,
  ORDER_ISSUE_STATUS_LABELS,
  ORDER_ISSUE_TYPE_LABELS,
  OrderIssueCreatedResponse,
  OrderIssueType,
  OrderIssuesResponse,
  cleanOrderIssueNote,
  orderIssueErrorText,
  orderIssueFormProblem,
  type OrderIssue,
  type OrderIssueStatus,
} from '@mygronext/shared';
import { ApiError, apiPost } from '../api/client';
import { istParts } from '../account/format';
import { SectionHeader, Skeleton, cx } from '../account/ui';
import { queryCache, useAccountQuery } from '../account/useAccountQuery';
import { shrinkPhoto, type ShrunkPhoto } from './photo';

const STATUS_TONE: Readonly<Record<OrderIssueStatus, string>> = {
  open: 'badge-soon',
  closed: 'badge-paid',
};

const when = (iso: string) => {
  const p = istParts(iso);
  return `${p.date}, ${p.time}`;
};

/** One request for help: type, status, reference, the note, photos sent, GroNext's replies. */
export function OrderIssueRow({ issue, withOrder }: { issue: OrderIssue; withOrder?: boolean }) {
  const handover = ORDER_ISSUE_HANDOVER_TEXT[issue.handover];
  return (
    <li className="report-row oh-row">
      <div className="report-top">
        <b className="report-type">{ORDER_ISSUE_TYPE_LABELS[issue.type]}</b>
        <span className={cx('badge', STATUS_TONE[issue.status])}>
          {ORDER_ISSUE_STATUS_LABELS[issue.status]}
        </span>
      </div>
      <p className="report-meta">
        {issue.ref}
        {withOrder ? (
          <>
            {', order '}
            <a href={`#order/${issue.orderId}`}>{issue.orderRef}</a>
          </>
        ) : null}
        , sent {when(issue.createdAt)}
        {issue.photoCount > 0
          ? `, ${issue.photoCount} ${issue.photoCount === 1 ? 'photo' : 'photos'}`
          : ''}
      </p>
      {/* Plain text only: React renders it as text. Never HTML. */}
      {issue.note && <p className="report-text">{issue.note}</p>}
      {handover && (
        <p className={cx('report-reply', issue.handover === 'not_received' && 'bad')}>{handover}</p>
      )}
      {issue.replies.length > 0 && (
        <ul className="oh-replies" aria-label="Replies from GroNext">
          {issue.replies.map((r, i) => (
            <li key={`${r.at}-${i}`} className="oh-reply">
              <span className="report-meta">
                {ORDER_ISSUE_REPLY_BY}, {when(r.at)}
              </span>
              <p className="report-text">{r.text}</p>
            </li>
          ))}
        </ul>
      )}
      {issue.status === 'open' && issue.handover === 'received' && (
        <p className="report-reply">{ORDER_ISSUE_REPLY_LINE}</p>
      )}
    </li>
  );
}

/** The form: what is wrong (6 choices), an optional note, up to 4 photos. */
function HelpForm({
  orderId,
  onSent,
  onBack,
}: {
  orderId: string;
  onSent: (i: OrderIssue) => void;
  onBack: () => void;
}) {
  const ids = useId();
  const [type, setType] = useState<OrderIssueType | ''>('');
  const [note, setNote] = useState('');
  const [photos, setPhotos] = useState<ShrunkPhoto[]>([]);
  const [busy, setBusy] = useState(false);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const count = [...(cleanOrderIssueNote(note) ?? '')].length;
  const urls = useRef<string[]>([]);
  urls.current = photos.map((p) => p.previewUrl);
  useEffect(() => () => urls.current.forEach((u) => URL.revokeObjectURL(u)), []);

  async function pick(files: FileList | null) {
    if (!files || files.length === 0) return;
    const room = ORDER_ISSUE_PHOTOS_MAX - photos.length;
    const chosen = [...files].slice(0, room);
    setError(files.length > room ? `Add at most ${ORDER_ISSUE_PHOTOS_MAX} photos.` : null);
    setReading(true);
    const done: ShrunkPhoto[] = [];
    for (const f of chosen) {
      try {
        done.push(await shrinkPhoto(f));
      } catch {
        setError(orderIssueErrorText('issue_photo'));
      }
    }
    setPhotos((p) => [...p, ...done].slice(0, ORDER_ISSUE_PHOTOS_MAX));
    setReading(false);
    if (fileRef.current) fileRef.current.value = '';
  }

  function remove(i: number) {
    setPhotos((p) => {
      const gone = p[i];
      if (gone) URL.revokeObjectURL(gone.previewUrl);
      return p.filter((_, n) => n !== i);
    });
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy || reading) return;
    const problem = orderIssueFormProblem(type, note, photos.length);
    if (problem || type === '') {
      setError(problem ?? 'Choose what the problem is.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const r = await apiPost(
        `/orders/${encodeURIComponent(orderId)}/issues`,
        {
          type,
          ...(note.trim() ? { note } : {}),
          ...(photos.length > 0 ? { photos: photos.map((p) => p.upload) } : {}),
        },
        OrderIssueCreatedResponse,
      );
      onSent(r.data);
    } catch (err) {
      setError(orderIssueErrorText(err instanceof ApiError ? err.code : 'network'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="report-form oh-form" onSubmit={(e) => void submit(e)} noValidate>
      <fieldset className="oh-types">
        <legend className="report-label">What is the problem?</legend>
        {OrderIssueType.options.map((t) => (
          <label key={t} className={cx('oh-type', type === t && 'on')}>
            <input
              type="radio"
              name={`${ids}-type`}
              value={t}
              checked={type === t}
              onChange={() => {
                setType(t);
                setError(null);
              }}
            />
            {ORDER_ISSUE_TYPE_LABELS[t]}
          </label>
        ))}
      </fieldset>
      <label className="report-label" htmlFor={`${ids}-n`}>
        Tell us more (optional)
      </label>
      <textarea
        id={`${ids}-n`}
        className="report-input report-area"
        rows={3}
        maxLength={ORDER_ISSUE_NOTE_MAX * 2}
        value={note}
        placeholder="For example: 1 of the 2 laptops was not in the box."
        onChange={(e) => setNote(e.target.value)}
      />
      {/* review P1 point 47: only the count (no "Plain text.") */}
      <p className="report-hint report-hint-count">
        <span className={cx('report-count', count > ORDER_ISSUE_NOTE_MAX && 'bad')}>
          {count} / {ORDER_ISSUE_NOTE_MAX}
        </span>
      </p>
      <div className="oh-photos">
        <span className="report-label">Photos (optional, up to {ORDER_ISSUE_PHOTOS_MAX})</span>
        {photos.length > 0 && (
          <ul className="oh-thumbs">
            {photos.map((p, i) => (
              <li key={p.previewUrl} className="oh-thumb">
                <img src={p.previewUrl} alt={`Photo ${i + 1}`} />
                <button
                  type="button"
                  className="link"
                  aria-label={`Remove photo ${i + 1}`}
                  onClick={() => remove(i)}
                >
                  Remove
                </button>
              </li>
            ))}
          </ul>
        )}
        {photos.length < ORDER_ISSUE_PHOTOS_MAX && (
          <label className={cx('btn act oh-add', reading && 'busy')}>
            <span className="btn-label">{reading ? 'Adding photo…' : 'Add photos'}</span>
            <input
              ref={fileRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              multiple
              className="sr-only"
              aria-label="Add photos"
              onChange={(e) => void pick(e.target.files)}
            />
          </label>
        )}
      </div>
      <p className="report-note">{ORDER_ISSUE_NOT_RMA_NOTE}</p>
      <div aria-live="polite">
        {error && (
          <p className="msg bad" role="alert">
            {error}
          </p>
        )}
      </div>
      <div className="od-req-acts">
        <button type="submit" className={cx('btn primary', busy && 'busy')}>
          <span className="btn-label">Send to GroNext</span>
        </button>
        <button type="button" className="link" onClick={onBack}>
          Back
        </button>
      </div>
    </form>
  );
}

/**
 * "Help with this order" on `#order/<id>` (Ruling 405): the order's requests for help with their
 * status and GroNext's replies, and a form to ask for help. Not on an order GroNext never got.
 */
export function OrderHelp({ orderId, canAsk }: { orderId: string; canAsk: boolean }) {
  const path = `/orders/${encodeURIComponent(orderId)}/issues`;
  const q = useAccountQuery(path, OrderIssuesResponse);
  const [open, setOpen] = useState(false);
  const [sent, setSent] = useState<OrderIssue | null>(null);
  const items = q.state === 'ok' ? (q.data?.items ?? []) : [];
  const shown = sent && !items.some((i) => i.id === sent.id) ? [sent, ...items] : items;

  if (!canAsk && shown.length === 0) return null;
  return (
    <section className="mod od-req oh" aria-labelledby="h-od-help">
      <SectionHeader id="h-od-help" title="Help with this order" />
      {q.state === 'loading' && <Skeleton rows={2} />}
      {shown.length > 0 && (
        <ul className="report-list" aria-label="Your requests for help">
          {shown.map((i) => (
            <OrderIssueRow key={i.id} issue={i} />
          ))}
        </ul>
      )}
      {sent && (
        <p className="msg good" role="status">
          Sent. Your reference is {sent.ref}. {ORDER_ISSUE_REPLY_LINE}
        </p>
      )}
      {canAsk &&
        (open ? (
          <HelpForm
            orderId={orderId}
            onBack={() => setOpen(false)}
            onSent={(i) => {
              setSent(i);
              setOpen(false);
              queryCache.invalidate(path, '/order-issues');
            }}
          />
        ) : (
          <>
            {shown.length === 0 && (
              <p className="co-text">
                Something missing, damaged or wrong, a late delivery or a question about the
                invoice? Tell us here.
              </p>
            )}
            <div className="od-req-acts">
              <button
                type="button"
                className="btn act"
                onClick={() => {
                  setOpen(true);
                  setSent(null);
                }}
              >
                {shown.length === 0 ? 'Get help with this order' : 'Ask about something else'}
              </button>
            </div>
          </>
        ))}
    </section>
  );
}

/** Account: the firm's requests for help on orders in the last 6 months (Ruling 405). */
export function MyOrderIssues() {
  const q = useAccountQuery('/order-issues', OrderIssuesResponse);
  const items = q.state === 'ok' ? (q.data?.items ?? []) : [];
  return (
    <section className="mod" aria-labelledby="h-my-issues">
      <SectionHeader id="h-my-issues" title="Help with orders" href="#orders" linkLabel="Orders" />
      {q.state === 'loading' ? (
        <Skeleton rows={2} />
      ) : q.state === 'ok' && items.length === 0 ? (
        <p className="report-empty">
          No requests for help in the last 6 months. Open an order to ask about it.
        </p>
      ) : q.state === 'ok' ? (
        <ul className="report-list">
          {items.slice(0, 10).map((i) => (
            <OrderIssueRow key={i.id} issue={i} withOrder />
          ))}
        </ul>
      ) : (
        <p className="report-empty">Your requests for help could not be loaded.</p>
      )}
    </section>
  );
}
