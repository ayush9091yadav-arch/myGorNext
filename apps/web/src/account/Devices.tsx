import { useCallback, useEffect, useState } from 'react';
import { DeviceList, type Device } from '@mygronext/shared';
import { z } from 'zod';
import { apiDelete, apiGet, apiPost } from '../api/client';
import { useSession } from '../session';
import { formatWhen } from './format';

/** Where the partner is signed in: each trusted device, this one marked, any one logged out. */
export function Devices() {
  const { signedOut } = useSession();
  const [devices, setDevices] = useState<Device[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [confirmAll, setConfirmAll] = useState(false);

  const load = useCallback(async () => {
    try {
      setDevices((await apiGet('/me/devices', DeviceList)).devices);
      setError('');
    } catch {
      setError('Your devices could not be loaded. Try again.');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const remove = async (d: Device) => {
    if (busy) return;
    setBusy(d.id);
    try {
      await apiDelete(`/me/devices/${d.id}`);
      if (d.current) {
        signedOut();
        return;
      }
      await load();
    } catch {
      setError('That device was not logged out. Try again.');
    } finally {
      setBusy('');
    }
  };

  const logoutAll = async () => {
    setBusy('all');
    try {
      await apiPost('/me/logout-all', {}, z.unknown());
      signedOut();
    } catch {
      setError('You were not logged out everywhere. Try again.');
      setBusy('');
      setConfirmAll(false);
    }
  };

  return (
    <section className="page-sec" aria-labelledby="t-devices">
      <h1 id="t-devices" className="title" tabIndex={-1}>
        Your devices
      </h1>
      <p className="lede">
        The phones and computers where you are signed in to the partner portal.
      </p>
      {error && (
        <p className="msg bad" role="alert">
          {error}
        </p>
      )}
      {devices === null && !error && <p className="msg">Loading…</p>}
      {devices && devices.length === 0 && <p className="msg">No devices yet.</p>}
      {devices && devices.length > 0 && (
        // role="list": Safari drops list semantics from a list-style:none list.
        <ul className="devices" role="list">
          {devices.map((d) => (
            <li key={d.id} className="device">
              <div className="device-main">
                <p className="device-name">
                  <span>{d.label}</span>
                  {d.current && <span className="tag">This device</span>}
                </p>
                <p className="device-meta">
                  {d.city && <>{d.city} · </>}Last used {formatWhen(d.lastUsedAt)}
                </p>
              </div>
              <button
                type="button"
                className="btn act"
                disabled={busy !== ''}
                aria-busy={busy === d.id ? 'true' : undefined}
                onClick={() => void remove(d)}
              >
                Log out this device
              </button>
            </li>
          ))}
        </ul>
      )}
      <button
        type="button"
        className="btn act danger"
        disabled={busy !== ''}
        onClick={() => setConfirmAll(true)}
      >
        Log out all devices
      </button>
      {confirmAll && (
        <div
          className="confirm"
          role="alertdialog"
          aria-labelledby="confirm-t"
          aria-describedby="confirm-d"
        >
          <p id="confirm-t" className="confirm-title">
            Log out all devices?
          </p>
          <p id="confirm-d">
            You will be signed out here and on every other device. Sign in again with your mobile
            number.
          </p>
          <div className="confirm-acts">
            <button
              type="button"
              className="btn primary"
              disabled={busy === 'all'}
              onClick={() => void logoutAll()}
            >
              Log out everywhere
            </button>
            <button
              type="button"
              className="btn act"
              autoFocus
              onClick={() => setConfirmAll(false)}
            >
              Cancel
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
