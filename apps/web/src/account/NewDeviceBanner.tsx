import { useEffect, useState } from 'react';
import {
  NEW_LOGIN_ABROAD,
  NEW_LOGIN_TOAST_MS,
  loginWhen,
  newLoginAlertOpen,
} from '@mygronext/shared';
import { z } from 'zod';
import { ApiError, apiDelete, apiPost } from '../api/client';
import { useMe, useSession } from '../session';
import { Icon } from './icons';

/**
 * "New login on <label>." shown once a new device signs in, until the partner answers (24 h at
 * most). "Not you? Log it out" removes that device (DELETE); "It was me" acknowledges it. Owner
 * 11-12-2026 ("the color!!!"): the plain white card with a hairline, a devices icon, ink words
 * and a muted time line; "It was me" the quiet white button, "Log it out" the red outline.
 */
export function NewDeviceBanner() {
  const me = useMe();
  const { reload } = useSession();
  const [busy, setBusy] = useState(false);
  const [gone, setGone] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [paused, setPaused] = useState(false);
  const nd = me.newDevice;
  const hidden = !nd || gone === nd.id || !newLoginAlertOpen(nd.at);
  const ndId = nd?.id;

  // Ruling 555: shown once for about 8 s (paused while the pointer or focus is on it), then marked seen.
  useEffect(() => {
    if (hidden || ndId === undefined || paused || busy || error !== '') return;
    const timer = setTimeout(() => {
      setGone(ndId);
      void apiPost(`/me/devices/${ndId}/seen`, {}, z.unknown()).catch(() => undefined);
    }, NEW_LOGIN_TOAST_MS);
    return () => clearTimeout(timer);
  }, [hidden, ndId, paused, busy, error]);

  if (!nd || hidden) return null;
  const when = loginWhen(nd.at);

  const act = async (fn: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await fn();
      setGone(nd.id);
      await reload();
    } catch (err) {
      // Code M9: 404 means the device is already gone (another tab or device): just refresh.
      if (err instanceof ApiError && err.status === 404) {
        setGone(nd.id);
        await reload();
        // Ruling 514: abroad, "It was me" waits for India; logging the device out still works.
      } else if (err instanceof ApiError && err.code === 'region_blocked')
        setError(NEW_LOGIN_ABROAD);
      else setError('That did not go through. Try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section
      className="new-login"
      aria-labelledby="new-login-t"
      onPointerEnter={() => setPaused(true)}
      onPointerLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
    >
      <h2 id="new-login-t" className="sr-only">
        New login
      </h2>
      <div className="new-login-top">
        <Icon name="devices" size={20} className="new-login-icon" />
        <div>
          <p>
            New login on <b>{nd.label}</b>.
          </p>
          {when && <p className="new-login-when">{when}</p>}
        </div>
      </div>
      <div className="new-login-acts">
        <button
          type="button"
          className="new-login-me"
          disabled={busy}
          onClick={() => void act(() => apiPost(`/me/devices/${nd.id}/ack`, {}, z.unknown()))}
        >
          It was me
        </button>
        <button
          type="button"
          className="new-login-out"
          disabled={busy}
          onClick={() => void act(() => apiDelete(`/me/devices/${nd.id}`))}
        >
          Not you? Log it out
        </button>
      </div>
      {error && (
        <p className="msg bad" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
