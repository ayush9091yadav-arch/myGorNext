import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { nextSlide, SLIDE_AUTO_MS, slideAutoAdvance } from '@mygronext/shared';
import { BUNDLED_SLIDES, shownSlide, useLoginSlides } from './slides';

/** How far a swipe must travel before it changes the slide (design: 60 px or 15% of the width). */
const SWIPE_PX = 60;

/**
 * The sign-in visual (Ruling 392): real product photos and real myGroNext screens in a box of
 * fixed ratio (no jump while a picture loads), the headline as real text under the picture, and
 * dots. It moves on every 4 s, pauses while the pointer, a finger or keyboard focus is on it and
 * never moves by itself with Reduce Motion. Swipe, the arrow keys or a dot change it by hand.
 * Phones: under the logo row on the number step; computers: the left column.
 */
export function Hero({ reduced = false }: { reduced?: boolean }) {
  const slides = useLoginSlides();
  /** Server pictures that failed to load (12c M2): their position shows the bundled slide. */
  const [failed, setFailed] = useState<ReadonlySet<string>>(() => new Set());
  const fail = (image: string) => {
    if (BUNDLED_SLIDES.some((b) => b.image === image)) return; // never loop on the fallback
    setFailed((f) => (f.has(image) ? f : new Set(f).add(image)));
  };
  const [index, setIndex] = useState(0);
  const [enter, setEnter] = useState(1);
  const [dragX, setDragX] = useState<number | null>(null);
  const [hover, setHover] = useState(false);
  const [focus, setFocus] = useState(false);
  const [hidden, setHidden] = useState(
    () => typeof document !== 'undefined' && document.visibilityState === 'hidden',
  );
  const drag = useRef<{
    x0: number;
    y0: number;
    dx: number;
    lock: boolean | null;
    w: number;
  } | null>(null);
  const current = Math.min(index, slides.length - 1);

  useEffect(() => {
    const on = () => setHidden(document.visibilityState === 'hidden');
    document.addEventListener('visibilitychange', on);
    return () => document.removeEventListener('visibilitychange', on);
  }, []);

  const auto = slideAutoAdvance({
    count: slides.length,
    reduced,
    paused: hover || focus || dragX !== null,
    hidden,
  });
  useEffect(() => {
    if (!auto) return;
    const id = setTimeout(() => {
      setEnter(1);
      setIndex((i) => nextSlide(Math.min(i, slides.length - 1), slides.length));
    }, SLIDE_AUTO_MS);
    return () => clearTimeout(id);
  }, [auto, index, slides.length]);

  const go = (n: number, dir?: number) => {
    const next = Math.max(0, Math.min(slides.length - 1, n));
    setEnter(dir ?? (next >= current ? 1 : -1));
    setIndex(next);
  };

  const down = (e: PointerEvent<HTMLElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if ((e.target as Element).closest('a,button')) return;
    drag.current = {
      x0: e.clientX,
      y0: e.clientY,
      dx: 0,
      lock: null,
      w: e.currentTarget.clientWidth,
    };
  };
  const move = (e: PointerEvent<HTMLElement>) => {
    const d = drag.current;
    if (!d) return;
    const mx = e.clientX - d.x0;
    const my = e.clientY - d.y0;
    if (d.lock === null && (Math.abs(mx) > 8 || Math.abs(my) > 8))
      d.lock = Math.abs(mx) > Math.abs(my);
    if (!d.lock) return;
    d.dx = mx;
    const edge = (current === 0 && mx > 0) || (current === slides.length - 1 && mx < 0);
    setDragX(edge ? mx * 0.25 : mx * 0.6);
  };
  const up = () => {
    const d = drag.current;
    drag.current = null;
    setDragX(null);
    const limit = d && d.w > 0 ? Math.min(SWIPE_PX, d.w * 0.15) : SWIPE_PX;
    if (!d?.lock || Math.abs(d.dx) <= limit) return;
    const n = current + (d.dx < 0 ? 1 : -1);
    if (n >= 0 && n < slides.length) go(n, d.dx < 0 ? 1 : -1);
  };
  const key = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key === 'ArrowRight') go(current + 1);
    else if (e.key === 'ArrowLeft') go(current - 1);
  };

  return (
    <section
      className={`hero${dragX !== null ? ' dragging' : ''}`}
      aria-roledescription="carousel"
      aria-label="What you can do on myGroNext"
      data-auto={auto ? 'on' : 'off'}
      style={{ ['--enter' as string]: String(enter) }}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={up}
      onPointerEnter={(e) => e.pointerType === 'mouse' && setHover(true)}
      onPointerLeave={(e) => e.pointerType === 'mouse' && setHover(false)}
      onFocus={() => setFocus(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setFocus(false);
      }}
      onKeyDown={key}
    >
      <div className="hero-track">
        {slides.map((server, i) => {
          const s = shownSlide(server, i, failed);
          return (
            <div
              key={`${server.order}-${server.image}`}
              className={`slide${i === current ? ' on' : ''}`}
              role="group"
              aria-roledescription="slide"
              aria-label={`${i + 1} of ${slides.length}`}
              aria-hidden={i !== current}
            >
              <div
                className="slide-frame"
                style={
                  i === current && dragX !== null
                    ? { transform: `translate3d(${dragX}px,0,0)` }
                    : undefined
                }
              >
                <picture>
                  {s.avif && <source type="image/avif" srcSet={s.avif} />}
                  <img
                    src={s.image}
                    alt={s.alt}
                    width={1080}
                    height={900}
                    loading={i === 0 ? 'eager' : 'lazy'}
                    decoding="async"
                    draggable={false}
                    onError={() => fail(s.image)}
                  />
                </picture>
              </div>
              {/* The headline as real text (the picture's alt already says it to screen readers). */}
              <p className="slide-head" aria-hidden="true">
                {s.alt}
              </p>
            </div>
          );
        })}
      </div>
      {slides.length > 1 && (
        <div className="dots" role="group" aria-label="Choose a slide">
          {slides.map((s, i) => (
            <button
              key={`${s.order}-${s.image}`}
              type="button"
              aria-label={`Slide ${i + 1} of ${slides.length}`}
              aria-current={i === current}
              onClick={() => go(i)}
            />
          ))}
        </div>
      )}
    </section>
  );
}
