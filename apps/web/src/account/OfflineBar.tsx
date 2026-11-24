import { useEffect, useState } from 'react';
import { OFFLINE_TEXT } from '@mygronext/shared';
import { Icon } from './icons';

/** `navigator.onLine`, read safely: online unless the browser says it is not. */
function onLineNow(): boolean {
  try {
    return navigator.onLine !== false;
  } catch {
    return true;
  }
}

/** The browser's own view of the connection, kept live by its online and offline events. */
export function useOnline(): boolean {
  const [on, setOn] = useState(onLineNow);
  useEffect(() => {
    const up = () => setOn(true);
    const down = () => setOn(false);
    window.addEventListener('online', up);
    window.addEventListener('offline', down);
    setOn(onLineNow());
    return () => {
      window.removeEventListener('online', up);
      window.removeEventListener('offline', down);
    };
  }, []);
  return on;
}

/**
 * Review P1 point 64 (Ruling 432 Part C): the web's offline bar, as the phone app has one (Ruling
 * 396). One thin line at the top of the band while the browser is offline; what is already on
 * the screen stays. Gone as soon as the connection is back.
 */
export function OfflineBar() {
  const online = useOnline();
  if (online) return null;
  return (
    <div className="offline-bar" role="status" aria-live="polite">
      <Icon name="alert" size={16} />
      <span>{OFFLINE_TEXT}</span>
    </div>
  );
}
