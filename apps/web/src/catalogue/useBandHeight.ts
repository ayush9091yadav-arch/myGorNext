import { useLayoutEffect, useState } from 'react';

/** The app's sticky band's height, so a bar can stick right under it (kept current). */
export function useBandHeight(): number {
  const [h, setH] = useState(0);
  useLayoutEffect(() => {
    const band = document.querySelector('.band');
    if (!band) return;
    const read = () => setH(Math.round(band.getBoundingClientRect().height));
    read();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(read);
    ro.observe(band);
    return () => ro.disconnect();
  }, []);
  return h;
}
