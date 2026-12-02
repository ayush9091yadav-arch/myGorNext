import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import {
  ACCOUNT_DELETION_TITLE,
  AccountDeletionState,
  DeviceList,
  deletionRowNote,
  deviceName,
  type Device,
} from '@mygronext/shared';
import { z } from 'zod';
import { ApiError, apiDelete, apiGet, apiPost } from '../api/client';
import { useSession } from '../session';
import { formatWhen } from './format';
import { Icon } from './icons';
import { Skeleton } from './Skeleton';
import { useLogOut } from './useLogOut';
import { followDeletionState } from './erased';
import './delete-account.css';

/** Where the partner is signed in: each trusted device, this one marked, any one logged out. */
export function Devices() {
  const { signedOut } = useSession();
  const out = useLogOut();
  const [devices, setDevices] = useState<Device[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [confirmAll, setConfirmAll] = useState(false);
  const allBtn = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDivElement>(null);

  const wasOpen = useRef(false);
  const closeConfirm = () => setConfirmAll(false);
  // Once the box is gone, focus goes back to the button that opened it.
  useEffect(() => {
    if (wasOpen.current && !confirmAll) allBtn.current?.focus();
    wasOpen.current = confirmAll;
  }, [confirmAll]);

  /** Tab and Shift+Tab stay inside the confirm box; Escape cancels it. */
  const onDialogKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      closeConfirm();
      return;
    }
    if (e.key !== 'Tab') return;
    const items = Array.from(
      dialog.current?.querySelectorAll<HTMLButtonElement>('button:not([disabled])') ?? [],
    );
    const first = items[0];
    const last = items[items.length - 1];
    if (!first || !last) return;
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  };

  // Ruling 501: the Delete my account row says where a request stands (and a decision is a notice).
  const [deleteNote, setDeleteNote] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    apiGet('/me/account-deletion', AccountDeletionState).then(
      (r) => {
        followDeletionState(r.data.request);
        if (live) setDeleteNote(deletionRowNote(r.data.request));
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, []);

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
    } catch (err) {
      // 404: it was already logged out (another tab or device). Show the list as it is now.
      if (err instanceof ApiError && err.status === 404 && !d.current) await load();
      else setError('That device was not logged out. Try again.');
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
      closeConfirm();
    }
  };

  return (
    <section className="mod devices-mod" id="devices" aria-labelledby="t-devices">
      <div className="sec-head">
        <h2 id="t-devices" className="sec-title" tabIndex={-1}>
          Your devices
        </h2>
        {devices && devices.length > 0 && (
          <span className="sec-count">{devices.length} signed in</span>
        )}
      </div>
      <p className="lede">The phones and computers where you are signed in to myGroNext.</p>
      {error && (
        <p className="msg bad" role="alert">
          {error}
        </p>
      )}
      {devices === null && !error && <Skeleton shape="orders" rows={3} />}
      {devices && devices.length === 0 && <p className="msg">No devices yet.</p>}
      {devices && devices.length > 0 && (
        // role="list": Safari drops list semantics from a list-style:none list.
        <ul className="devices" role="list" aria-label="Signed-in devices">
          {devices.map((d) => (
            <li key={d.id} className="device">
              <span className="device-ic" aria-hidden="true">
                <Icon
                  name={
                    d.kind === 'app' || /iphone|android|phone|mobile|app/i.test(d.label)
                      ? 'phone'
                      : 'devices'
                  }
                  size={22}
                />
              </span>
              <div className="device-main">
                <p className="device-name">
                  <span>{deviceName(d)}</span>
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
      {/* Ruling 501: Delete my account, above Log out */}
      <a className="devices-delete" href="#delete-account">
        <b>{ACCOUNT_DELETION_TITLE}</b>
        {deleteNote !== null && <span>{deleteNote}</span>}
      </a>
      {/* Owner 28-11: a phone width has no "You & Account" menu, so Log out sits here */}
      <div className="devices-out">
        <button
          type="button"
          className="btn act"
          aria-busy={out.leaving ? 'true' : undefined}
          onClick={() => void out.logOut()}
        >
          Log out
        </button>
        {out.error && (
          <p className="msg bad" role="alert">
            {out.error}
          </p>
        )}
      </div>
      <button
        ref={allBtn}
        type="button"
        className="btn act danger"
        disabled={busy !== ''}
        onClick={() => setConfirmAll(true)}
      >
        Log out all devices
      </button>
      {confirmAll && (
        <div
          ref={dialog}
          className="confirm"
          role="alertdialog"
          aria-modal="true"
          onKeyDown={onDialogKey}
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
            <button type="button" className="btn act" autoFocus onClick={closeConfirm}>
              Cancel
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
