import { useEffect, useState } from 'react';
import { NEW_LOGIN_ABROAD, NEW_LOGIN_TOAST_MS, newLoginAlertOpen } from '@mygronext/shared';
import { z } from 'zod';
import { ApiError, apiDelete, apiPost } from '../api/client';
import { useMe, useSession } from '../session';

/**
 * "New login on <label>." shown once a new device signs in, until the partner answers, for 24 h at most.
 * "Not you? Log it out" removes that device (DELETE); "It was me" acknowledges it.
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
      <p>
        New login on <b>{nd.label}</b>.
      </p>
      <div className="new-login-acts">
        <button
          type="button"
          className="btn act"
          disabled={busy}
          onClick={() => void act(() => apiDelete(`/me/devices/${nd.id}`))}
        >
          Not you? Log it out
        </button>
        <button
          type="button"
          className="link"
          disabled={busy}
          onClick={() => void act(() => apiPost(`/me/devices/${nd.id}/ack`, {}, z.unknown()))}
        >
          It was me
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
