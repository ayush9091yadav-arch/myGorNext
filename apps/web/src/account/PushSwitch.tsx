import { useEffect, useId, useState } from 'react';
import { BRAND } from '@mygronext/shared';
import { loadPush, turnOff, turnOn, type PushSwitchState } from '../push/push';

type Note = 'blocked' | 'unsupported' | 'failed' | null;

const WORDS: Record<Exclude<Note, null>, string> = {
  blocked: `Notifications are blocked for ${BRAND.name} in this browser. Allow them in the browser's site settings, then turn this on.`,
  unsupported: `This browser cannot get ${BRAND.name} notifications.`,
  failed: 'That did not go through. Try again.',
};

/**
 * Plan 15 (Rulings 315, 319): the browser push switch, for this browser only. Hidden where the
 * browser cannot do it or push is not offered; the browser is asked only when it is turned on.
 */
export function PushSwitch() {
  const id = useId();
  const [state, setState] = useState<PushSwitchState | 'loading'>('loading');
  const [note, setNote] = useState<Note>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    void loadPush().then((r) => {
      if (!live) return;
      setState(r.state);
      if (r.state === 'blocked') setNote('blocked');
    });
    return () => {
      live = false;
    };
  }, []);

  if (state === 'loading' || state === 'hidden') return null;

  const toggle = async (want: boolean) => {
    if (busy) return;
    setBusy(true);
    setNote(null);
    try {
      if (want) {
        const r = await turnOn();
        if (r === 'on') setState('on');
        else {
          setState(r === 'blocked' ? 'blocked' : 'off');
          setNote(r);
        }
      } else if (await turnOff()) setState('off');
      else setNote('failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="push-switch">
      <label className="check-row push-row">
        <input
          type="checkbox"
          checked={state === 'on'}
          disabled={busy}
          aria-describedby={`${id}-help`}
          onChange={(e) => void toggle(e.target.checked)}
        />
        Notifications in this browser
      </label>
      <p id={`${id}-help`} className="note-help push-help">
        A short notice on this device when something new arrives. It names the document, the order
        or the brand, never an amount.
      </p>
      {note !== null && (
        <p
          className={note === 'failed' ? 'msg bad' : 'msg push-note'}
          role={note === 'failed' ? 'alert' : 'status'}
        >
          {WORDS[note]}
        </p>
      )}
    </div>
  );
}
