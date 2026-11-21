import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import logoOnDark from '../assets/brand/mygronext-lockup-dark.svg';
import { callUrl } from './contact';
import { BUNDLED_SLIDES, shownSlide, useLoginSlides } from './slides';

/** How far a swipe must travel before it changes the slide (design: 60 px or 15% of the width). */
const SWIPE_PX = 60;

/**
 * The phone hero (design F): slides first, the sign-in sheet below. Swipe or tap a dot; no
 * auto-rotate. The slide follows the finger, then settles on the next one or springs back.
 * Hidden on desktop (the simple card) and after the number step.
 */
export function Hero() {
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
  const drag = useRef<{
    x0: number;
    y0: number;
    dx: number;
    lock: boolean | null;
    w: number;
  } | null>(null);
  const current = Math.min(index, slides.length - 1);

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
      style={{ ['--enter' as string]: String(enter) }}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={up}
      onKeyDown={key}
    >
      <img className="hero-logo" src={logoOnDark} alt="myGroNext" width={140} height={25} />
      <a className="help-pill" href={callUrl()}>
        Help
      </a>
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
            style={
              i === current && dragX !== null
                ? { transform: `translate3d(${dragX}px,0,0)` }
                : undefined
            }
          >
            <img
              src={s.image}
              alt={s.alt}
              loading={i === 0 ? 'eager' : 'lazy'}
              decoding="async"
              draggable={false}
              onError={() => fail(s.image)}
            />
          </div>
        );
      })}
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
    </section>
  );
}
