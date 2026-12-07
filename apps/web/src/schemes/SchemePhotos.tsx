import { useEffect, useRef, useState, type PointerEvent as RPointerEvent } from 'react';
import {
  schemePhotoLabel,
  schemePhotoPath,
  schemePhotoRatio,
  type SchemePhoto,
} from '@mygronext/shared';
import { API_BASE } from '../api/client';
import { Icon } from '../account/icons';
import { cx } from '../account/ui';

/**
 * The photos staff attached to a scheme (feed change 14): the posters. A scheme with no photo
 * renders nothing at all (no box, no gap), so its page is exactly what it was.
 */

export const schemePhotoSrc = (id: string, size: 'thumb' | 'full') =>
  `${API_BASE}${schemePhotoPath(id, size)}`;

/** A small picture (the list card's thumbnail, the pop-up's poster): the thumbnail copy, whole. */
export function SchemeThumb({
  photo,
  className,
  size = 'thumb',
  fit = false,
}: {
  photo: SchemePhoto | null | undefined;
  className?: string;
  size?: 'thumb' | 'full';
  /** The box takes the picture's own shape (4:5 to 2:1), so a wide poster has no grey bars. */
  fit?: boolean;
}) {
  const [failed, setFailed] = useState(false);
  if (!photo || failed) return null;
  return (
    <span
      className={cx('sch-thumb', className)}
      style={fit ? { aspectRatio: String(schemePhotoRatio(photo)) } : undefined}
    >
      <img
        src={schemePhotoSrc(photo.id, size)}
        alt=""
        width={photo.w}
        height={photo.h}
        loading="lazy"
        decoding="async"
        onError={() => setFailed(true)}
      />
    </span>
  );
}

/** The large photo on the scheme page: a swipeable row with dots when there are several. */
export function SchemeGallery({ photos, title }: { photos: SchemePhoto[]; title: string }) {
  const [i, setI] = useState(0);
  const [open, setOpen] = useState(false);
  const rail = useRef<HTMLDivElement>(null);
  const n = photos.length;
  if (n === 0) return null;
  const go = (to: number) => {
    const el = rail.current;
    const k = Math.max(0, Math.min(n - 1, to));
    setI(k);
    el?.scrollTo?.({ left: k * el.clientWidth, behavior: 'smooth' });
  };
  const onScroll = () => {
    const el = rail.current;
    if (el && el.clientWidth > 0) setI(Math.round(el.scrollLeft / el.clientWidth));
  };
  const cur = photos[Math.min(i, n - 1)];
  return (
    <figure
      className="sch-gal"
      aria-roledescription={n > 1 ? 'carousel' : undefined}
      aria-label={`${title} photos`}
      style={{ ['--sch-ratio' as string]: String(schemePhotoRatio(photos[0])) }}
    >
      <div className="sch-gal-stage">
        <div ref={rail} className="sch-gal-rail" onScroll={onScroll}>
          {photos.map((p, k) => (
            <button
              key={p.id}
              type="button"
              className="sch-gal-slide"
              aria-label={`Open ${schemePhotoLabel(k, n)} full screen`}
              aria-roledescription={n > 1 ? 'slide' : undefined}
              onClick={() => {
                setI(k);
                setOpen(true);
              }}
            >
              <img
                src={schemePhotoSrc(p.id, 'full')}
                alt={p.caption ?? `${title}, ${schemePhotoLabel(k, n)}`}
                width={p.w}
                height={p.h}
                loading={k === 0 ? 'eager' : 'lazy'}
                decoding="async"
                draggable={false}
              />
            </button>
          ))}
        </div>
        {n > 1 && (
          <>
            <button
              type="button"
              className="sch-gal-nav is-prev"
              aria-label="Previous photo"
              disabled={i === 0}
              onClick={() => go(i - 1)}
            >
              <Icon name="chevron" size={20} className="flip" />
            </button>
            <button
              type="button"
              className="sch-gal-nav is-next"
              aria-label="Next photo"
              disabled={i === n - 1}
              onClick={() => go(i + 1)}
            >
              <Icon name="chevron" size={20} />
            </button>
          </>
        )}
      </div>
      {n > 1 && (
        <div className="sch-dots" role="group" aria-label="Choose a photo">
          {photos.map((p, k) => (
            <button
              key={p.id}
              type="button"
              className={cx('sch-dot', k === i && 'is-on')}
              aria-label={schemePhotoLabel(k, n)}
              aria-current={k === i || undefined}
              onClick={() => go(k)}
            />
          ))}
        </div>
      )}
      {cur?.caption && <figcaption className="sch-gal-cap">{cur.caption}</figcaption>}
      {open && (
        <PhotoViewer
          photos={photos}
          start={Math.min(i, n - 1)}
          title={title}
          onClose={(k) => {
            setOpen(false);
            go(k);
          }}
        />
      )}
    </figure>
  );
}

const MAX_ZOOM = 5;

/**
 * The full-screen viewer: the wide copy contained in the screen, pinch to zoom (two fingers),
 * drag to move a zoomed picture, double tap (or double click) to zoom in and out, the mouse wheel
 * on a computer, arrows and Esc on a keyboard.
 */
function PhotoViewer({
  photos,
  start,
  title,
  onClose,
}: {
  photos: SchemePhoto[];
  start: number;
  title: string;
  onClose: (index: number) => void;
}) {
  const n = photos.length;
  const [k, setK] = useState(start);
  const [z, setZ] = useState({ s: 1, x: 0, y: 0 });
  const pts = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<{ d: number; s: number } | null>(null);
  const lastTap = useRef(0);
  const back = useRef<HTMLButtonElement>(null);
  const p = photos[k]!;
  const reset = () => setZ({ s: 1, x: 0, y: 0 });
  const move = (to: number) => {
    if (to < 0 || to >= n) return;
    setK(to);
    reset();
  };
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    back.current?.focus();
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = overflow;
      prev?.focus?.();
    };
  }, []);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose(k);
      else if (e.key === 'ArrowLeft') move(k - 1);
      else if (e.key === 'ArrowRight') move(k + 1);
    };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  });
  const clamp = (s: number) => Math.min(MAX_ZOOM, Math.max(1, s));
  const dist = () => {
    const [a, b] = [...pts.current.values()];
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
  };
  const down = (e: RPointerEvent) => {
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    pts.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.current.size === 2) gesture.current = { d: dist(), s: z.s };
    else if (e.pointerType !== 'mouse') {
      const t = Date.now();
      if (t - lastTap.current < 300)
        setZ((c) => (c.s > 1 ? { s: 1, x: 0, y: 0 } : { ...c, s: 2.5 }));
      lastTap.current = t;
    }
  };
  const moveP = (e: RPointerEvent) => {
    const old = pts.current.get(e.pointerId);
    if (!old) return;
    pts.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.current.size === 2 && gesture.current && gesture.current.d > 0) {
      const s = clamp((gesture.current.s * dist()) / gesture.current.d);
      setZ((c) => (s === 1 ? { s, x: 0, y: 0 } : { ...c, s }));
    } else if (pts.current.size === 1 && z.s > 1) {
      setZ((c) => ({ ...c, x: c.x + e.clientX - old.x, y: c.y + e.clientY - old.y }));
    }
  };
  const up = (e: RPointerEvent) => {
    pts.current.delete(e.pointerId);
    if (pts.current.size < 2) gesture.current = null;
  };
  return (
    <div
      className="sch-view"
      role="dialog"
      aria-modal="true"
      aria-label={`${title}, ${schemePhotoLabel(k, n)}`}
    >
      <div className="sch-view-bar">
        <span className="sch-view-count">{n > 1 ? schemePhotoLabel(k, n) : ''}</span>
        <button
          ref={back}
          type="button"
          className="sch-view-x"
          aria-label="Close photo"
          onClick={() => onClose(k)}
        >
          <Icon name="close" size={22} />
        </button>
      </div>
      <div
        className="sch-view-stage"
        onPointerDown={down}
        onPointerMove={moveP}
        onPointerUp={up}
        onPointerCancel={up}
        onDoubleClick={() => setZ((c) => (c.s > 1 ? { s: 1, x: 0, y: 0 } : { ...c, s: 2.5 }))}
        onWheel={(e) => setZ((c) => ({ ...c, s: clamp(c.s * (e.deltaY < 0 ? 1.15 : 1 / 1.15)) }))}
      >
        <img
          key={p.id}
          src={schemePhotoSrc(p.id, 'full')}
          alt={p.caption ?? `${title}, ${schemePhotoLabel(k, n)}`}
          draggable={false}
          style={{
            transform: `translate(${z.x}px, ${z.y}px) scale(${z.s})`,
            ...(z.s === 1 ? { transition: 'transform 0.15s' } : {}),
          }}
        />
      </div>
      {n > 1 && (
        <>
          <button
            type="button"
            className="sch-view-nav is-prev"
            aria-label="Previous photo"
            disabled={k === 0}
            onClick={() => move(k - 1)}
          >
            <Icon name="chevron" size={22} className="flip" />
          </button>
          <button
            type="button"
            className="sch-view-nav is-next"
            aria-label="Next photo"
            disabled={k === n - 1}
            onClick={() => move(k + 1)}
          >
            <Icon name="chevron" size={22} />
          </button>
        </>
      )}
      {p.caption && <p className="sch-view-cap">{p.caption}</p>}
    </div>
  );
}
