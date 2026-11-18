import { useRef, useState } from 'react';
import { useLoginSlides } from './slides';

/**
 * The slides on phones: swipe (scroll-snap) with dots that follow; no auto-rotate. Space is
 * reserved at 16:9, so nothing jumps when the images load.
 * TODO(design): the phone layout moves to option D (slides first); placement waits for
 * direction-f.html.
 */
export function Banner() {
  const slides = useLoginSlides();
  const [current, setCurrent] = useState(0);
  const track = useRef<HTMLDivElement>(null);
  const onScroll = () => {
    const t = track.current;
    if (!t) return;
    const kids = Array.from(t.children) as HTMLElement[];
    let best = 0;
    let bd = Infinity;
    kids.forEach((k, i) => {
      const d = Math.abs(k.offsetLeft - 16 - t.scrollLeft);
      if (d < bd) {
        bd = d;
        best = i;
      }
    });
    setCurrent(best);
  };
  return (
    <section className="banner" aria-roledescription="carousel" aria-label="Offers and news">
      <div
        className="track"
        ref={track}
        tabIndex={0}
        aria-label="Offers and news, swipe for more"
        onScroll={onScroll}
      >
        {slides.map((s, i) => (
          <figure
            key={`${s.order}-${s.image}`}
            className="slide"
            role="group"
            aria-roledescription="slide"
            aria-label={`${i + 1} of ${slides.length}`}
          >
            <img
              src={s.image}
              alt={s.alt}
              width={1200}
              height={675}
              loading={i === 0 ? 'eager' : 'lazy'}
              decoding="async"
            />
          </figure>
        ))}
      </div>
      <div className="dots" aria-hidden="true">
        {slides.map((s, i) => (
          <i key={`${s.order}-${s.image}`} className={i === current ? 'on' : ''} />
        ))}
      </div>
    </section>
  );
}
