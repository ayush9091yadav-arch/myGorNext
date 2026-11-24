import { useEffect, useState } from 'react';
import { busyCountdown } from '@mygronext/shared';
import logo from '../assets/brand/mygronext-lockup-light.svg';

/**
 * Review P0 point 63: /me was refused as busy (429). The band and the logo stay, the words say
 * the server is busy (never "check your connection": the connection is fine), a countdown runs
 * to the next try and the yellow Try again asks at once.
 */
export function BusyScreen({ seconds, onRetry }: { seconds: number; onRetry: () => void }) {
  const [left, setLeft] = useState(seconds);
  useEffect(() => {
    setLeft(seconds);
    const t = setInterval(() => setLeft((n) => Math.max(n - 1, 0)), 1000);
    return () => clearInterval(t);
  }, [seconds]);
  useEffect(() => {
    if (left === 0) onRetry();
  }, [left, onRetry]);
  return (
    // `app`: the signed-in frame's look, so Try again is the standard yellow main button
    // (`.app .btn.primary`, review P1), full width up to 320 px, not a bare link-like button.
    <div className="app busy-page">
      <header className="band busy-band">
        <span className="busy-logo">
          <img src={logo} alt="myGroNext" width={132} height={23} />
        </span>
      </header>
      <main className="boot busy-main">
        <p role="status" aria-live="polite">
          {busyCountdown(left)}
        </p>
        <button type="button" className="btn primary" onClick={onRetry}>
          <span className="btn-label">Try again</span>
        </button>
      </main>
    </div>
  );
}
